// 通过 CDP 检查渲染进程状态并截图（开发调试用）
import fs from 'node:fs';

const PORT = process.env.CDP_PORT || 9222;

const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = list.find((t) => t.type === 'page');
if (!page) {
  console.error('no page target');
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const msgId = ++id;
    pending.set(msgId, { resolve, reject });
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });
}

const logs = [];
await new Promise((r) => (ws.onopen = r));
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
    else p.resolve(msg.result);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    logs.push('EXCEPTION: ' + JSON.stringify(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
  } else if (msg.method === 'Runtime.consoleAPICalled') {
    logs.push(`console.${msg.params.type}: ` + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
  } else if (msg.method === 'Log.entryAdded') {
    logs.push(`log.${msg.params.entry.level}: ${msg.params.entry.text}`);
  }
};

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');

const probe = await send('Runtime.evaluate', {
  expression: `(() => {
    const c = document.querySelector('canvas');
    return JSON.stringify({
      hasPet: typeof window.__pet,
      canvasW: c?.width, canvasH: c?.height,
      dpr: window.devicePixelRatio,
      states: window.__pet ? window.__pet.brain.state : null,
      catX: window.__pet ? window.__pet.brain.x.toFixed(2) : null,
      catY: window.__pet ? window.__pet.brain.y.toFixed(2) : null,
      children: window.__pet ? window.__pet.scene.children.length : null,
      glLost: window.__pet ? window.__pet.renderer.getContext().isContextLost() : null,
    });
  })()`,
  returnByValue: true,
});
console.log('PROBE', probe.result.value);

const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(process.argv[2] || 'cdp-shot.png', Buffer.from(shot.data, 'base64'));

// 再等 1.5 秒看是否有运行期报错
await new Promise((r) => setTimeout(r, 1500));
console.log('LOGS', logs.length ? logs.join('\n') : '(none)');
ws.close();
