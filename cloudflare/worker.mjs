import { DurableObject } from 'cloudflare:workers';

const INVITE_TTL_MS = 30 * 60 * 1000;
const MAX_FRAME_BYTES = 2048;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function randomBytes(count) {
  const bytes = new Uint8Array(count);
  crypto.getRandomValues(bytes);
  return bytes;
}

function randomHex(count) {
  return [...randomBytes(count)].map((n) => n.toString(16).padStart(2, '0')).join('');
}

function randomToken(count) {
  return btoa(String.fromCharCode(...randomBytes(count)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

function randomInviteCode() {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const bytes = randomBytes(16);
  let bits = 0;
  let value = 0;
  let code = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      code += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) code += alphabet[(value << (5 - bits)) & 31];
  return code;
}

async function digest(value) {
  const bytes = new TextEncoder().encode(String(value));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((n) => n.toString(16).padStart(2, '0')).join('');
}

async function readJson(request) {
  try { return await request.json(); } catch { return null; }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health' && request.method === 'GET') return json({ ok: true });
    const id = env.PAIR_HUB.idFromName('aria-cuddle-pairs');
    return env.PAIR_HUB.get(id).fetch(request);
  },
};

export class PairHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/v1/pair/create') {
      return this.ctx.blockConcurrencyWhile(() => this.createPair());
    }
    if (request.method === 'POST' && url.pathname === '/v1/pair/join') {
      return this.ctx.blockConcurrencyWhile(() => this.joinPair(request));
    }
    if (request.method === 'POST' && url.pathname === '/v1/pair/refresh') {
      return this.ctx.blockConcurrencyWhile(() => this.refreshInvite(request));
    }
    if (request.method === 'POST' && url.pathname === '/v1/pair/revoke') {
      return this.ctx.blockConcurrencyWhile(() => this.revokePair(request));
    }
    if (request.method === 'GET' && url.pathname === '/v1/ws') return this.openSocket(request, url);
    return json({ error: 'not found' }, 404);
  }

  async createPair() {
    const pairId = randomHex(16);
    const deviceToken = randomToken(32);
    const inviteCode = randomInviteCode();
    const inviteHash = await digest(inviteCode);
    const inviteExpiresAt = Date.now() + INVITE_TTL_MS;
    const record = {
      pairId,
      tokenHashes: [await digest(deviceToken), null],
      inviteHash,
      inviteExpiresAt,
      createdAt: Date.now(),
    };
    await this.ctx.storage.put(`pair:${pairId}`, record);
    await this.ctx.storage.put(`invite:${inviteHash}`, { pairId, expiresAt: inviteExpiresAt });
    return json({ pairId, deviceToken, inviteCode, inviteExpiresAt, pairComplete: false });
  }

  async refreshInvite(request) {
    const body = await readJson(request);
    if (!body || typeof body.pairId !== 'string' || !/^[a-f0-9]{32}$/.test(body.pairId) || typeof body.deviceToken !== 'string') {
      return json({ error: '请求无效' }, 400);
    }

    const key = `pair:${body.pairId}`;
    const record = await this.ctx.storage.get(key);
    const tokenHash = await digest(body.deviceToken);
    if (!record || record.tokenHashes[0] !== tokenHash) {
      return json({ error: '只有邀请发起方可以重新生成配对码' }, 403);
    }
    if (record.tokenHashes[1]) {
      return json({ error: '对方已经加入配对，无需重新生成邀请' }, 409);
    }

    if (record.inviteHash) await this.ctx.storage.delete(`invite:${record.inviteHash}`);
    const inviteCode = randomInviteCode();
    const inviteHash = await digest(inviteCode);
    const inviteExpiresAt = Date.now() + INVITE_TTL_MS;
    record.inviteHash = inviteHash;
    record.inviteExpiresAt = inviteExpiresAt;
    await this.ctx.storage.put(key, record);
    await this.ctx.storage.put(`invite:${inviteHash}`, { pairId: body.pairId, expiresAt: inviteExpiresAt });
    return json({ pairId: body.pairId, inviteCode, inviteExpiresAt, pairComplete: false });
  }

  async joinPair(request) {
    const body = await readJson(request);
    if (!body || typeof body.inviteCode !== 'string' || !/^[A-Za-z0-9_-]{20,40}$/.test(body.inviteCode)) {
      return json({ error: '邀请内容无效' }, 400);
    }
    let inviteHash = await digest(body.inviteCode);
    let invite = await this.ctx.storage.get(`invite:${inviteHash}`);
    if (!invite && /^[0-9A-HJKMNP-TV-Z]{20,40}$/i.test(body.inviteCode)) {
      inviteHash = await digest(body.inviteCode.toUpperCase());
      invite = await this.ctx.storage.get(`invite:${inviteHash}`);
    }
    if (!invite || invite.expiresAt < Date.now()) {
      if (invite) await this.ctx.storage.delete(`invite:${inviteHash}`);
      return json({ error: '邀请已过期或已使用，请让对方重新生成' }, 410);
    }
    const key = `pair:${invite.pairId}`;
    const record = await this.ctx.storage.get(key);
    if (!record || record.tokenHashes[1]) return json({ error: '配对已完成或不存在' }, 409);

    const deviceToken = randomToken(32);
    record.tokenHashes[1] = await digest(deviceToken);
    record.inviteHash = null;
    record.inviteExpiresAt = null;
    await this.ctx.storage.put(key, record);
    await this.ctx.storage.delete(`invite:${inviteHash}`);
    for (const socket of this.ctx.getWebSockets(record.pairId)) {
      const attachment = socket.deserializeAttachment() || {};
      if (attachment.authenticated && attachment.slot === 0) {
        try { socket.send(JSON.stringify({ type: 'pair-status', pairComplete: true })); } catch {}
      }
    }
    return json({ pairId: record.pairId, deviceToken, pairComplete: true });
  }

  async revokePair(request) {
    const body = await readJson(request);
    if (!body || typeof body.pairId !== 'string' || !/^[a-f0-9]{32}$/.test(body.pairId) || typeof body.deviceToken !== 'string') {
      return json({ error: '请求无效' }, 400);
    }
    const key = `pair:${body.pairId}`;
    const record = await this.ctx.storage.get(key);
    if (!record || !record.tokenHashes.includes(await digest(body.deviceToken))) {
      return json({ error: '配对不存在或凭据无效' }, 403);
    }

    if (record.inviteHash) await this.ctx.storage.delete(`invite:${record.inviteHash}`);
    for (const socket of this.ctx.getWebSockets(body.pairId)) {
      try {
        socket.send(JSON.stringify({ type: 'revoked' }));
        socket.close(4000, 'pair revoked');
      } catch {}
    }
    await this.ctx.storage.delete(key);
    return json({ ok: true });
  }

  async openSocket(request, url) {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return json({ error: 'websocket upgrade required' }, 426);
    }
    const pairId = url.searchParams.get('pair') || '';
    if (!/^[a-f0-9]{32}$/.test(pairId) || !(await this.ctx.storage.get(`pair:${pairId}`))) {
      return json({ error: '配对不存在' }, 404);
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [pairId]);
    server.serializeAttachment({ pairId, authenticated: false, slot: null, lastSentAt: 0 });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(socket, frame) {
    let text;
    if (typeof frame === 'string') text = frame;
    else text = new TextDecoder().decode(frame);
    if (new TextEncoder().encode(text).length > MAX_FRAME_BYTES) {
      socket.close(4002, 'message too large');
      return;
    }
    let message;
    try { message = JSON.parse(text); } catch {
      socket.close(4002, 'invalid message');
      return;
    }

    const attachment = socket.deserializeAttachment() || {};
    if (!attachment.authenticated) {
      if (message.type !== 'auth' || typeof message.token !== 'string') {
        socket.close(4003, 'authentication required');
        return;
      }
      const record = await this.ctx.storage.get(`pair:${attachment.pairId}`);
      const tokenHash = await digest(message.token);
      const slot = record ? record.tokenHashes.indexOf(tokenHash) : -1;
      if (slot < 0) {
        socket.close(4003, 'invalid device token');
        return;
      }
      attachment.authenticated = true;
      attachment.slot = slot;
      attachment.lastSentAt = 0;
      socket.serializeAttachment(attachment);
      socket.send(JSON.stringify({
        type: 'ready',
        pairComplete: !!record.tokenHashes[1],
        inviteExpiresAt: record.tokenHashes[1] ? null : (record.inviteExpiresAt || null),
      }));
      for (const peer of this.ctx.getWebSockets(attachment.pairId)) {
        if (peer === socket) continue;
        const peerAttachment = peer.deserializeAttachment() || {};
        if (peerAttachment.authenticated && peerAttachment.slot !== slot) {
          peer.send(JSON.stringify({ type: 'peer-status', online: true }));
          socket.send(JSON.stringify({ type: 'peer-status', online: true }));
        }
      }
      return;
    }

    if (message.type !== 'cuddle') return;
    const now = Date.now();
    if (now - Number(attachment.lastSentAt || 0) < 1000) return;
    attachment.lastSentAt = now;
    socket.serializeAttachment(attachment);
    const event = JSON.stringify({ type: 'cuddle', id: randomHex(12), sentAt: now });
    for (const peer of this.ctx.getWebSockets(attachment.pairId)) {
      if (peer === socket) continue;
      const peerAttachment = peer.deserializeAttachment() || {};
      if (peerAttachment.authenticated && peerAttachment.slot !== attachment.slot) {
        try { peer.send(event); } catch {}
      }
    }
  }

  async webSocketClose(socket) {
    const attachment = socket.deserializeAttachment() || {};
    if (!attachment.authenticated) return;
    for (const peer of this.ctx.getWebSockets(attachment.pairId)) {
      if (peer === socket) continue;
      const peerAttachment = peer.deserializeAttachment() || {};
      if (peerAttachment.authenticated && peerAttachment.slot !== attachment.slot) {
        try { peer.send(JSON.stringify({ type: 'peer-status', online: false })); } catch {}
      }
    }
  }
}
