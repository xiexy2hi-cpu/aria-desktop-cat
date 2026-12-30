import { DurableObject } from 'cloudflare:workers';

const INVITE_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_FRAME_BYTES = 2048;
const FREE_RELAY_LIMIT = 10;
const DISPLAY_RECEIPT_MS = 7_500;
const CUDDLE_SIGNALS = new Set(['miss-you', 'cheer', 'goodnight']);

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
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/v1/pair/create') {
      return this.ctx.blockConcurrencyWhile(() => this.createPair(request));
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
    if (request.method === 'POST' && url.pathname === '/v1/license/redeem') {
      return this.ctx.blockConcurrencyWhile(() => this.redeemLicense(request));
    }
    if (request.method === 'POST' && url.pathname === '/v1/admin/license-code') {
      return this.ctx.blockConcurrencyWhile(() => this.createLicenseCode(request));
    }
    if (request.method === 'GET' && url.pathname === '/v1/ws') return this.openSocket(request, url);
    return json({ error: 'not found' }, 404);
  }

  async createPair(request) {
    const body = await readJson(request);
    if (!body || typeof body.installationId !== 'string' || !/^[a-f0-9]{32}$/.test(body.installationId)) {
      return json({ error: '请更新 Aria 后再创建配对' }, 426);
    }
    const pairId = randomHex(16);
    const deviceToken = randomToken(32);
    const inviteCode = randomInviteCode();
    const inviteHash = await digest(inviteCode);
    const inviteExpiresAt = Date.now() + INVITE_TTL_MS;
    const installationHash = await this.installationHash(body?.installationId, deviceToken);
    const record = {
      pairId,
      tokenHashes: [await digest(deviceToken), null],
      installationHashes: [installationHash, null],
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
    if (!body || typeof body.installationId !== 'string' || !/^[a-f0-9]{32}$/.test(body.installationId)) {
      return json({ error: '请更新 Aria 后再加入配对' }, 426);
    }
    if (!body || typeof body.inviteCode !== 'string' || !/^[A-Za-z0-9_-]{20,40}$/.test(body.inviteCode)) {
      return json({ error: '邀请内容无效' }, 400);
    }
    let inviteHash = await digest(body.inviteCode);
    let invite = await this.ctx.storage.get(`invite:${inviteHash}`);
    if (!invite && /^[0-9A-HJKMNP-TV-Z]{20,40}$/i.test(body.inviteCode)) {
      inviteHash = await digest(body.inviteCode.toUpperCase());
      invite = await this.ctx.storage.get(`invite:${inviteHash}`);
    }
    if (!invite || invite.expiresAt <= Date.now()) {
      if (invite) await this.ctx.storage.delete(`invite:${inviteHash}`);
      return json({ error: '邀请已过期或已使用，请让对方重新生成' }, 410);
    }
    const key = `pair:${invite.pairId}`;
    const record = await this.ctx.storage.get(key);
    if (!record || record.tokenHashes[1]) return json({ error: '配对已完成或不存在' }, 409);

    const deviceToken = randomToken(32);
    record.tokenHashes[1] = await digest(deviceToken);
    if (!Array.isArray(record.installationHashes)) record.installationHashes = [null, null];
    record.installationHashes[1] = await this.installationHash(body.installationId, deviceToken);
    record.entitlementId = await this.ensureEntitlementId(record);
    record.inviteHash = null;
    record.inviteExpiresAt = null;
    await this.ctx.storage.put(key, record);
    await this.ctx.storage.delete(`invite:${inviteHash}`);
    const entitlement = await this.getEntitlement(record);
    for (const socket of this.ctx.getWebSockets(record.pairId)) {
      const attachment = socket.deserializeAttachment() || {};
      if (attachment.authenticated && attachment.slot === 0) {
        try { socket.send(JSON.stringify({ type: 'pair-status', pairComplete: true, ...entitlement })); } catch {}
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

  async installationHash(installationId, deviceToken) {
    if (typeof installationId === 'string' && /^[a-f0-9]{32}$/.test(installationId)) {
      return digest(installationId);
    }
    // Older clients did not send an installation ID. Keep them usable with a
    // per-pair identity; updated clients use a stable ID across re-pairing.
    return digest(`legacy:${deviceToken}`);
  }

  async ensureEntitlementId(record) {
    if (!record.tokenHashes?.[1]) return null;
    if (typeof record.entitlementId === 'string') return record.entitlementId;
    if (!Array.isArray(record.installationHashes)) record.installationHashes = [null, null];
    for (let slot = 0; slot < 2; slot += 1) {
      if (!record.installationHashes[slot]) {
        record.installationHashes[slot] = await digest(`legacy:${record.tokenHashes[slot]}`);
      }
    }
    const identity = [...record.installationHashes].sort().join(':');
    record.entitlementId = await digest(`aria-pair:${identity}`);
    const entitlementKey = `entitlement:${record.entitlementId}`;
    if (!(await this.ctx.storage.get(entitlementKey))) {
      await this.ctx.storage.put(entitlementKey, { used: 0, unlocked: false, updatedAt: Date.now() });
    }
    return record.entitlementId;
  }

  async getEntitlement(record) {
    const entitlementId = await this.ensureEntitlementId(record);
    if (!entitlementId) return { used: 0, limit: FREE_RELAY_LIMIT, unlocked: false, remaining: FREE_RELAY_LIMIT };
    const key = `entitlement:${entitlementId}`;
    let value = await this.ctx.storage.get(key);
    if (!value) {
      value = { used: 0, unlocked: false, updatedAt: Date.now() };
      await this.ctx.storage.put(key, value);
    }
    const used = Math.min(FREE_RELAY_LIMIT, Math.max(0, Number(value.used) || 0));
    const unlocked = value.unlocked === true;
    return { used, limit: FREE_RELAY_LIMIT, unlocked, remaining: unlocked ? null : Math.max(0, FREE_RELAY_LIMIT - used) };
  }

  async displayLedger(record) {
    const entitlementId = await this.ensureEntitlementId(record);
    const key = `entitlement:${entitlementId}`;
    const row = await this.ctx.storage.get(key) || { used: 0, unlocked: false };
    const now = Date.now();
    const pending = Array.isArray(row.pendingDisplays)
      ? row.pendingDisplays.filter(item => item.expires > now)
      : [];
    return { key, row, pending };
  }

  async writeDisplayLedger(ledger, { used = ledger.row.used, unlocked = ledger.row.unlocked } = {}) {
    await this.ctx.storage.put(ledger.key, {
      ...ledger.row, used, unlocked, pendingDisplays: ledger.pending, updatedAt: Date.now(),
    });
  }

  async updateEntitlement(record, value) {
    const ledger = await this.displayLedger(record);
    await this.writeDisplayLedger(ledger, value);
    return this.publishEntitlement(record);
  }

  async publishEntitlement(record) {
    const entitlement = await this.getEntitlement(record);
    const payload = JSON.stringify({ type: 'entitlement', ...entitlement });
    for (const socket of this.ctx.getWebSockets(record.pairId)) {
      const attachment = socket.deserializeAttachment() || {};
      if (attachment.authenticated) {
        try { socket.send(payload); } catch {}
      }
    }
    return entitlement;
  }

  async redeemLicense(request) {
    const body = await readJson(request);
    if (!body || typeof body.pairId !== 'string' || !/^[a-f0-9]{32}$/.test(body.pairId)
      || typeof body.deviceToken !== 'string' || typeof body.code !== 'string'
      || body.code.trim().length < 7 || body.code.trim().length > 128) {
      return json({ error: '请求无效' }, 400);
    }
    const key = `pair:${body.pairId}`;
    const record = await this.ctx.storage.get(key);
    const tokenHash = await digest(body.deviceToken);
    if (!record || !record.tokenHashes?.[1] || !record.tokenHashes.includes(tokenHash)) {
      return json({ error: '请先完成两台设备的配对' }, 403);
    }
    const normalizedCode = body.code.trim().toLowerCase();
    const entitlement = await this.getEntitlement(record);
    const trialCode = String(this.env.TRIAL_UNLOCK_CODE || '').trim().toLowerCase();
    if (trialCode.length >= 7 && normalizedCode === trialCode) {
      if (entitlement.unlocked) return json({ entitlement });
      return json({ entitlement: await this.updateEntitlement(record, {
        used: entitlement.used,
        unlocked: true,
      }) });
    }

    const licenseHash = await digest(normalizedCode);
    const licenseKey = `license:${licenseHash}`;
    const license = await this.ctx.storage.get(licenseKey);
    if (!license) return json({ error: '验证码无效，请检查后重试' }, 400);
    if (entitlement.unlocked) return json({ entitlement });
    if (license.redeemedAt) return json({ error: '此一次性验证码已经使用' }, 409);

    license.redeemedAt = Date.now();
    license.redeemedBy = record.entitlementId || await this.ensureEntitlementId(record);
    await this.ctx.storage.put(licenseKey, license);
    return json({ entitlement: await this.updateEntitlement(record, {
      used: entitlement.used,
      unlocked: true,
    }) });
  }

  async createLicenseCode(request) {
    const expectedSecret = String(this.env.ADMIN_CODE_SECRET || '');
    const authorization = request.headers.get('authorization') || '';
    if (expectedSecret.length < 32 || authorization !== `Bearer ${expectedSecret}`) {
      return json({ error: '未授权' }, 401);
    }
    const code = `ARIA-${randomHex(16).toUpperCase()}`;
    const codeHash = await digest(code.toLowerCase());
    await this.ctx.storage.put(`license:${codeHash}`, { createdAt: Date.now(), redeemedAt: null });
    return json({ code, oneTime: true }, 201);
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
      if (!record.tokenHashes[1]) {
        attachment.pairComplete = false;
      }
      if (record.tokenHashes[1]) {
        await this.ensureEntitlementId(record);
        await this.ctx.storage.put(`pair:${attachment.pairId}`, record);
      }
      attachment.authenticated = true;
      attachment.slot = slot;
      attachment.lastSentAt = 0;
      attachment.receipts = message.receipts === true;
      attachment.signals = attachment.receipts && message.signals === true;
      attachment.displayReceipts = attachment.receipts && message.displayReceipts === true;
      attachment.socketId = randomHex(12);
      socket.serializeAttachment(attachment);
      socket.send(JSON.stringify({
        type: 'ready',
        displayReceipts: true,
        pairComplete: !!record.tokenHashes[1],
        inviteExpiresAt: record.tokenHashes[1] ? null : (record.inviteExpiresAt || null),
        ...(await this.getEntitlement(record)),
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

    const id = typeof message.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(message.id) ? message.id : null;
    const peers = () => this.ctx.getWebSockets(attachment.pairId).filter(peer => {
      if (peer === socket) return false;
      const other = peer.deserializeAttachment() || {};
      return other.authenticated && other.slot !== attachment.slot;
    });
    const result = (target, cid, status, test = false) => {
      try { target.send(JSON.stringify({ type: 'cuddle-result', id: cid, status, test })); } catch {}
    };
    if (message.type === 'cuddle-rendered' || message.type === 'cuddle-not-rendered') {
      if (!id || !attachment.receipts) return;
      const rendered = message.type === 'cuddle-rendered';
      if (attachment.displayReceipts) {
        await this.ctx.blockConcurrencyWhile(async () => {
          const record = await this.ctx.storage.get(`pair:${attachment.pairId}`);
          if (!record?.tokenHashes?.[1]) return;
          const ledger = await this.displayLedger(record);
          const index = ledger.pending.findIndex(pending => pending.eventId === id
            && pending.pairId === attachment.pairId && pending.fromSlot !== attachment.slot
            && pending.receiverSocket === attachment.socketId);
          if (index < 0) return; // late, repeated, expired or not the intended receiving window
          const [pending] = ledger.pending.splice(index, 1);
          const wasUsed = Math.min(FREE_RELAY_LIMIT, Math.max(0, Number(ledger.row.used) || 0));
          const charges = rendered && !pending.test && ledger.row.unlocked !== true;
          if (rendered && pending.test && pending.testKey) await this.ctx.storage.put(pending.testKey, true);
          // Quota and settlement are one write, so a replay after restart cannot charge again.
          await this.writeDisplayLedger(ledger, { used: charges ? Math.min(FREE_RELAY_LIMIT, wasUsed + 1) : wasUsed });
          if (charges) await this.publishEntitlement(record);
          for (const peer of peers()) {
            const other = peer.deserializeAttachment() || {};
            if (other.socketId === pending.senderSocket && other.receipts && pending.id) {
              result(peer, pending.id, rendered ? 'received' : 'not-rendered', pending.test);
              break;
            }
          }
        });
        return;
      }
      if (!rendered) return;
      for (const peer of peers()) {
        const other = peer.deserializeAttachment();
        const pending = other.pendingReceipt;
        if (!pending || pending.eventId !== id || pending.expires < Date.now()) continue;
        delete other.pendingReceipt;
        peer.serializeAttachment(other);
        result(peer, pending.id, 'received', pending.test);
      }
      return;
    }
    if (!['cuddle', 'cuddle-test', 'cuddle-signal'].includes(message.type)) return;
    const test = message.type === 'cuddle-test';
    const isSignal = message.type === 'cuddle-signal';
    const signal = isSignal && CUDDLE_SIGNALS.has(message.signal) ? message.signal : null;
    if (test && (!id || !attachment.receipts)) return;
    if (isSignal && (!id || !attachment.signals || !signal)) return;
    const reply = (status) => { if (id && attachment.receipts) result(socket, id, status, test); };
    await this.ctx.blockConcurrencyWhile(async () => {
      const now = Date.now();
      if (now - Number(attachment.lastSentAt || 0) < 1000) { reply('busy'); return; }
      if (attachment.pendingReceipt?.expires > now) { reply('busy'); return; }
      const record = await this.ctx.storage.get(`pair:${attachment.pairId}`);
      if (!record?.tokenHashes?.[1]) { reply('unpaired'); return; }
      const online = peers();
      if (!online.length) { reply('peer-offline'); return; }
      const modern = online.filter(peer => {
        const target = peer.deserializeAttachment() || {};
        return target.receipts === true && (!isSignal || target.signals === true);
      });
      const displayPeers = modern.filter(peer => peer.deserializeAttachment()?.displayReceipts === true);
      if ((test || isSignal) && (!modern.length || (attachment.displayReceipts && !displayPeers.length))) {
        reply('peer-upgrade');
        return;
      }

      const entitlement = await this.getEntitlement(record);
      const ledger = await this.displayLedger(record);
      const fromDevice = record.installationHashes?.[attachment.slot] || String(attachment.slot);
      if (ledger.pending.some(pending => pending.fromDevice === fromDevice)) { reply('busy'); return; }
      const testKey = test ? `test-touch:${await this.ensureEntitlementId(record)}:${fromDevice}` : null;
      if (testKey && await this.ctx.storage.get(testKey)) { reply('test-used'); return; }
      if (!test && !entitlement.unlocked
        && entitlement.remaining > 0 && entitlement.remaining <= ledger.pending.filter(pending => !pending.test).length) {
        reply('busy');
        return;
      }
      if (!test && !entitlement.unlocked && entitlement.remaining <= 0) {
        const notice = JSON.stringify({ type: 'trial-exhausted', ...entitlement });
        try { socket.send(notice); } catch {}
        reply('limit');
        for (const peer of online) { try { peer.send(notice); } catch {} }
        return;
      }
      const eventId = randomHex(12);
      const payload = JSON.stringify({
        type: 'cuddle', id: eventId, sentAt: now, test,
        ...(signal ? { signal } : {}),
      });
      // Upgrade path: reserve, never debit, until the intended receiving window proves display.
      // Store by the shared entitlement so a reconnect, Worker restart or role swap cannot evade it.
      if (displayPeers.length) {
        if (ledger.pending.length >= 2) { reply('busy'); return; }
        attachment.socketId ||= randomHex(12);
        attachment.lastSentAt = now;
        socket.serializeAttachment(attachment);
        for (const peer of displayPeers) {
          const target = peer.deserializeAttachment() || {};
          if (!target.socketId) continue;
          ledger.pending.push({
            eventId, id, fromDevice, pairId: attachment.pairId, fromSlot: attachment.slot,
            receiverSocket: target.socketId, senderSocket: attachment.socketId,
            expires: now + DISPLAY_RECEIPT_MS, test, testKey,
          });
          await this.writeDisplayLedger(ledger);
          try { peer.send(payload); return; } catch {
            ledger.pending.pop();
            await this.writeDisplayLedger(ledger);
          }
        }
        reply('peer-offline');
        return;
      }

      // Legacy receivers keep their existing transport delivery and quota contract.
      // New clients are told 'forwarded', not 'received', for legacy display.
      // Send to the peer's current modern socket when possible. Duplicate sessions
      // must not each play the same touch or mislead the sender about receipt.
      const targets = modern.length ? modern : online;
      let delivered = false;
      for (const peer of targets) {
        try { peer.send(payload); delivered = true; break; } catch {}
      }
      if (!delivered) { reply('peer-offline'); return; }
      attachment.lastSentAt = now;
      attachment.pendingReceipt = modern.length && id && attachment.receipts && !attachment.displayReceipts
        ? { eventId, id, expires: now + 7500, test } : null;
      socket.serializeAttachment(attachment);
      if (testKey) await this.ctx.storage.put(testKey, true);
      else if (!entitlement.unlocked) await this.updateEntitlement(record, { used: entitlement.used + 1, unlocked: false });
      if (!modern.length || attachment.displayReceipts) reply('forwarded');
    });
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
