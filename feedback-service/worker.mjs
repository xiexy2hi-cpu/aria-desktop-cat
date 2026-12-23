// Dedicated anonymous feedback service. No relay binding, installation IDs,
// partner information, content logging or public read operation.
const MAX_BODY = 4096;
const MAX_TEXT = 500;
const MAX_DAILY = 100;
const RETENTION_DAYS = 90;
const DAY = 86_400_000;
const noCache = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
const json = (value, status = 200) => new Response(JSON.stringify(value), {status, headers:noCache});
const hidden = () => json({error:'not found'},404);

async function boundedJson(request) {
  if (Number(request.headers.get('content-length')) > MAX_BODY) return null;
  if (!request.body || request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return null;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const {value,done} = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BODY) { await reader.cancel(); return null; }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length; }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch {
    return null;
  } finally { reader.releaseLock(); }
}
async function isAdmin(request, secret) {
  const header = request.headers.get('authorization') || '';
  if (typeof secret !== 'string' || secret.length < 32 || header.length > 512 || !header.startsWith('Bearer ')) return false;
  const encode = s => new TextEncoder().encode(s);
  const [a,b] = await Promise.all([
    crypto.subtle.digest('SHA-256',encode(header.slice(7))),
    crypto.subtle.digest('SHA-256',encode(secret)),
  ]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let different=0;
  for(let i=0;i<x.length;i++) different |= x[i]^y[i];
  return different === 0;
}
function validate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 2 || typeof value.requestId !== 'string' || !/^[a-f0-9]{32}$/.test(value.requestId) ||
      typeof value.text !== 'string') return null;
  const text = value.text.trim();
  if (!text || text.length > MAX_TEXT || /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(text)) return null;
  return {requestId:value.requestId,text};
}
function uint(raw, fallback, max) {
  if(raw === null) return fallback;
  if(!/^(0|[1-9][0-9]{0,15})$/.test(raw)) return null;
  const n=Number(raw);
  return Number.isSafeInteger(n) && n <= max ? n : null;
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/v1/admin/feedback' && request.method === 'GET') {
        if (!await isAdmin(request,env.FEEDBACK_ADMIN_TOKEN)) return hidden();
        const after = uint(url.searchParams.get('after'), 0, Number.MAX_SAFE_INTEGER);
        const limit = uint(url.searchParams.get('limit'), 50, 50);
        if(after===null || limit===null || limit<1) return json({error:'invalid cursor'},400);
        const rows = await env.FEEDBACK_DB.prepare(
          'SELECT id, message AS text, created_at AS createdAt FROM feedback WHERE id > ? AND created_at >= ? ORDER BY id ASC LIMIT ?'
        ).bind(after,Date.now()-RETENTION_DAYS*DAY,limit+1).all();
        const items = rows.results.slice(0,limit);
        const nextAfter = items.length ? items.at(-1).id : after;
        return json({items,nextAfter,hasMore:rows.results.length>limit,retentionDays:RETENTION_DAYS});
      }
      if (url.pathname !== '/v1/feedback' || request.method !== 'POST') return hidden();
      const input = validate(await boundedJson(request));
      if (!input) return json({error:'invalid feedback'},400);
      const now = Date.now();
      const dayStart = Math.floor(now/DAY)*DAY;
      // One atomic statement enforces deduplication and a bounded daily write
      // volume, even under parallel requests. A repeated ID returns a receipt
      // only if the exact original content matched.
      const result = await env.FEEDBACK_DB.prepare(
        'INSERT INTO feedback(request_id,message,created_at) SELECT ?,?,? WHERE (SELECT count(*) FROM feedback WHERE created_at>=?) < ? ON CONFLICT(request_id) DO NOTHING RETURNING id'
      ).bind(input.requestId,input.text,now,dayStart,MAX_DAILY).first();
      if (result) return json({accepted:true,requestId:input.requestId},201);
      const existing = await env.FEEDBACK_DB.prepare('SELECT message FROM feedback WHERE request_id = ?').bind(input.requestId).first();
      if (existing) {
        if (existing.message === input.text) return json({accepted:true,requestId:input.requestId});
        return json({error:'request conflict'},409);
      }
      return json({error:'daily feedback limit'},429);
    } catch {
      // Do not expose or log error details, request contents or author token.
      return json({error:'service unavailable'},503);
    }
  },
  async scheduled(_event, env) {
    await env.FEEDBACK_DB.prepare('DELETE FROM feedback WHERE created_at < ?').bind(Date.now()-RETENTION_DAYS*DAY).run();
  },
};
