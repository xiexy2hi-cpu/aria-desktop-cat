// 走路朝向探针：设 walk → 连续采样 x/yaw/dir + 截图
import fs from 'node:fs';

const PORT = process.env.CDP_PORT || 9222;
const outDir = process.argv[2] || 'shots/debug/walk';
const n = Number(process.argv[3] || 6);
const gap = Number(process.argv[4] || 260);
const dir = Number(process.argv[5] || 1);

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
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
  }
};

const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
  return r.result?.value;
};

await send('Page.reload', { ignoreCache: true });
await new Promise((r) => setTimeout(r, 2600));
await ev(`window.__pet.brain.setState('walk'); window.__pet.brain.dir = ${dir}; window.__pet.brain.x = 0; 1`);

const rows = [];
for (let i = 0; i < n; i++) {
  await new Promise((r) => setTimeout(r, gap));
  const s = await ev(`JSON.stringify({s:window.__pet.brain.state,dir:window.__pet.brain.dir,bx:+window.__pet.brain.x.toFixed(3),yaw:+window.__pet.cat.pose.yaw.toFixed(2),rx:+window.__pet.cat.root.position.x.toFixed(3),sx:window.__pet.cat.quad.scale.x})`);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`${outDir}_${i}.png`, Buffer.from(shot.data, 'base64'));
  rows.push({ i, ...JSON.parse(s) });
}
console.log(JSON.stringify(rows, null, 0));
ws.close();
