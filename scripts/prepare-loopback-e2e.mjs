import fs from 'node:fs';
const relay='http://127.0.0.1:8791';
const ws='ws://127.0.0.1:8791';
function patch(file,pairs) {
  let data=fs.readFileSync(file,'utf8');
  for (const [from,to] of pairs) {
    if(data.split(from).length!==2) throw new Error('Test patch no longer matches '+file);
    data=data.replace(from,to);
  }
  fs.writeFileSync(file,data);
}
const isolatedQaRefs=new Set(['refs/heads/test/aria-pair-loopback-e2e','refs/heads/test/aria-041-polish','refs/heads/test/aria-gesture-1229']);
if (process.env.GITHUB_ACTIONS !== 'true' || !isolatedQaRefs.has(process.env.REF_FOR_LOOPBACK)) {
  throw new Error('Loopback build only belongs on the isolated QA runner');
}
patch('main.js',[
  ['  tray.setContextMenu(menu);', `  tray.setContextMenu(menu);
  // CI-only: exercise the actual native menu callback on the installed client.
  if (process.argv.includes(ISOLATED_TEST_FLAG)) {
    ipcMain.removeHandler('qa-local-tray-action');
    ipcMain.handle('qa-local-tray-action', (event, choice) => {
      if (!isDesktopPetSender(event) || !['pet','cuddle'].includes(choice)) throw Error('Isolated tray test only');
      const label = choice === 'pet' ? '摸摸它' : '二丫和黑猫贴贴';
      const item = menu.items.find(item => item.label === label);
      if (!item || !item.enabled) throw Error('Missing local tray action');
      item.click(item, win, {});
      return true;
    });
  }`],
  ["const FEEDBACK_URL = 'https://aria-feedback.xiexy2hi.workers.dev/v1/feedback';",
   "const FEEDBACK_URL = process.argv.includes(ISOLATED_TEST_FLAG) ? 'http://127.0.0.1:8792/v1/feedback' : 'https://aria-feedback.xiexy2hi.workers.dev/v1/feedback';"],
  ["const DEFAULT_CUDDLE_RELAY_URL = 'https://aria-cuddle-relay.xiexy2hi.workers.dev';",
   `const DEFAULT_CUDDLE_RELAY_URL = '${relay}';`],
  ["  if (url.protocol !== 'https:' || url.username || url.password) {",
   `  if (url.origin === '${relay}' && !url.username && !url.password && process.argv.includes(ISOLATED_TEST_FLAG)) return url.origin;
  if (url.protocol !== 'https:' || url.username || url.password) {`],
]);
patch('preload.js',[
  ["  setInteractive: (on) => ipcRenderer.send('interactive', !!on),",
   "  qaLocalTrayAction: (choice) => ipcRenderer.invoke('qa-local-tray-action', choice),\n  setInteractive: (on) => ipcRenderer.send('interactive', !!on),"],
  ["    url.protocol = 'wss:';",
 `    url.protocol = url.origin === '${relay}' ? 'ws:' : 'wss:';`]]);
patch('renderer/index.html',[['connect-src wss://aria-cuddle-relay.xiexy2hi.workers.dev;',`connect-src ${ws};`]]);
const fixtureCode=process.env.ARIA_QA_TRIAL_CODE;
if(!/^qa[a-z0-9]{5,30}$/.test(fixtureCode||'')) throw Error('Missing isolated synthetic fixture');
fs.writeFileSync('cloudflare/wrangler-e2e.toml',`name = "aria-cuddle-loopback-e2e"
main = "worker.mjs"
compatibility_date = "2026-12-08"
workers_dev = false
[vars]
TRIAL_UNLOCK_CODE = "${fixtureCode}"
[[durable_objects.bindings]]
name = "PAIR_HUB"
class_name = "PairHub"
[[migrations]]
tag = "v1"
new_sqlite_classes = ["PairHub"]
`);
