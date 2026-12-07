// 批量截图各状态，裁剪到猫所在区域：node scripts/states.mjs outDir
import fs from 'node:fs';
import path from 'node:path';

const outDir = process.argv[2] || '.';
const PORT = process.env.CDP_PORT || 9222;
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
  } else if (msg.method === 'Runtime.exceptionThrown') {
    console.log('EXCEPTION', msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  }
};

await send('Runtime.enable');
await send('Page.enable');
await send('Page.reload', { ignoreCache: true });
await new Promise((r) => setTimeout(r, 2200));
await send('Runtime.evaluate', { expression: `window.__pet.cat.setBlinkEnabled(false); 1` });

const size = await send('Runtime.evaluate', { expression: `JSON.stringify({w: innerWidth, h: innerHeight})`, returnByValue: true });
const { w, h } = JSON.parse(size.result.value);

const states = [
  ['walk', 900],
  ['groom', 900],
  ['sleep', 1200],
  ['eat', 1200],
  ['pounce', 1300],
  ['stretch', 700],
];

for (const [state, wait] of states) {
  await send('Runtime.evaluate', {
    expression: `window.__pet.brain.x = 0; window.__pet.brain.dir = 1; window.__pet.brain.y = 0; window.__pet.brain.setState(${JSON.stringify(state)}); 1`,
  });
  await new Promise((r) => setTimeout(r, wait));
  const clip = { x: w / 2 - 150, y: h - 230, width: 300, height: 230, scale: 2 };
  const shot = await send('Page.captureScreenshot', { format: 'png', clip });
  const file = path.join(outDir, `state-${state}.png`);
  fs.writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log('saved', file);
}
ws.close();
