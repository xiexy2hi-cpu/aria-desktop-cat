// 通过 Node inspector 读取 Electron 主进程里窗口的真实状态
const port = process.argv[2] || 9229;
const expr =
  process.argv[3] ||
  `(() => { const { BrowserWindow } = require('electron'); const all = BrowserWindow.getAllWindows(); return JSON.stringify(all.map(w => ({ b: w.getBounds(), vis: w.isVisible(), op: w.getOpacity(), top: w.isAlwaysOnTop(), focus: w.isFocused(), transparent: w.isVisible() }))); })()`;

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const target = list.find((t) => t.webSocketDebuggerUrl);
if (!target) {
  console.error('no inspector target');
  process.exit(1);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
});
const send = (method, params = {}) =>
  new Promise((res) => {
    const myId = ++id;
    pending.set(myId, res);
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
await new Promise((r) => ws.addEventListener('open', r));
await send('Runtime.enable');
const out = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
console.log(JSON.stringify(out.result?.result?.value ?? out.result ?? out, null, 2));
ws.close();
