// 按 URL 片段选择调试目标并截图：node scripts/shot-target.mjs settings shots/x.png
import fs from 'node:fs';

const PORT = process.env.CDP_PORT || 9222;
const match = process.argv[2] || '';
const out = process.argv[3] || 'shot.png';

const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const target = list.find((t) => t.type === 'page' && t.url.includes(match));
if (!target) {
  console.error('未找到目标:', match);
  process.exit(1);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
ws.onopen = () => {
  ws.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params: { format: 'png' } }));
};
ws.onmessage = (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id === 1) {
    if (!msg.result) {
      console.error('截图失败', JSON.stringify(msg));
      process.exit(1);
    }
    fs.writeFileSync(out, Buffer.from(msg.result.data, 'base64'));
    console.log('saved', out, target.url);
    ws.close();
  }
};
ws.onerror = (err) => {
  console.error('ws error', err.message);
  process.exit(1);
};
