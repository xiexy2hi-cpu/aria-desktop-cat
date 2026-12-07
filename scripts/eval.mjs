// 在渲染进程执行一段 JS 并返回结果（开发调试用）：node scripts/eval.mjs "<expr>" [out.png] [delayMs]
import fs from 'node:fs';

const PORT = process.env.CDP_PORT || 9222;
const expr = process.argv[2] || '1';
const out = process.argv[3];
const delay = Number(process.argv[4] || 0);

const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = list.find((t) => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const msgId = ++id;
    pending.set(msgId, { resolve, reject });
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });

await new Promise((r) => (ws.onopen = r));
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
  }
};

const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
if (r.exceptionDetails) console.log('EXCEPTION:', JSON.stringify(r.exceptionDetails, null, 2));
else console.log(typeof r.result.value === 'string' ? r.result.value : JSON.stringify(r.result.value, null, 2));

if (out && delay >= 0) {
  if (delay) await new Promise((res) => setTimeout(res, delay));
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
}
ws.close();
