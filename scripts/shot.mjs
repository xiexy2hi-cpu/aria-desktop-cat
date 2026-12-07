// 重新加载渲染进程 → 设定状态 → 截图：node scripts/shot.mjs out.png [state] [waitMs]
import fs from 'node:fs';

const out = process.argv[2] || 'shot.png';
const state = process.argv[3] || '';
const wait = Number(process.argv[4] || 1200);
const PORT = process.env.CDP_PORT || 9222;

async function target() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  return list.find((t) => t.type === 'page');
}

const page = await target();
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const logs = [];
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
    logs.push('EXCEPTION ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
  } else if (msg.method === 'Runtime.consoleAPICalled') {
    logs.push(`console.${msg.params.type}: ` + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  }
};

await send('Runtime.enable');
await send('Page.enable');
await send('Page.reload', { ignoreCache: true });
await new Promise((r) => setTimeout(r, 2200));

if (state) {
  await send('Runtime.evaluate', { expression: `window.__pet.cat.setBlinkEnabled(false); window.__pet.brain.x = 0; window.__pet.brain.dir = 1; 1` });
  await send('Runtime.evaluate', { expression: `window.__pet.brain.setState(${JSON.stringify(state)}); 1` });
}
await new Promise((r) => setTimeout(r, wait));

const probe = await send('Runtime.evaluate', {
  expression: `(window.__pet ? JSON.stringify({state: window.__pet.brain.state, x:+window.__pet.brain.x.toFixed(2), y:+window.__pet.brain.y.toFixed(2)}) : 'no __pet')`,
  returnByValue: true,
});
console.log('PROBE', probe.result.value);

const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
if (logs.length) console.log('LOGS\n' + logs.join('\n'));
ws.close();
