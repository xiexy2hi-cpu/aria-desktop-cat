const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const vm = require('node:vm');
const root = resolve(__dirname, '..');
const mainSource = readFileSync(join(root, 'main.js'), 'utf8');
const petSource = readFileSync(join(root, 'renderer', 'app.js'), 'utf8');
const bootCode = petSource.slice(petSource.indexOf('function handleCommand('), petSource.indexOf('// ---------------- 主循环'));

test('pet window can read only scale and mute; full settings remain restricted', () => {
  const handlers = new Map();
  const pet = { mainFrame: {} };
  const settingsWindow = { mainFrame: {} };
  const app = {
    requestSingleInstanceLock: () => true,
    getVersion: () => '0.3.0',
    whenReady: () => ({ then() {} }),
    on() {},
    isPackaged: false,
  };
  const ipcMain = { on() {}, handle(name, handler) { handlers.set(name, handler); } };
  const context = vm.createContext({
    require(name) {
      if (name === 'electron') return { app, ipcMain };
      if (name === 'electron-updater') return { autoUpdater: {} };
      return require(name);
    },
    console, __dirname: root, pet, settingsWindow,
  });
  vm.runInContext(mainSource, context, { filename: 'main.js' });
  vm.runInContext('win = { isDestroyed: () => false, webContents: pet }; settingsWin = { isDestroyed: () => false, webContents: settingsWindow }; settings.scale = 1.25; settings.mute = true;', context);
  const petSettings = handlers.get('get-pet-settings');
  assert.deepEqual({ ...petSettings({ sender: pet, senderFrame: pet.mainFrame }) }, { scale: 1.25, mute: true });
  assert.throws(() => petSettings({ sender: pet, senderFrame: {} }), /外观设置/);
  assert.throws(() => petSettings({ sender: settingsWindow, senderFrame: settingsWindow.mainFrame }), /外观设置/);
  assert.throws(() => handlers.get('get-settings')({ sender: pet }), /设置窗口/);
  assert.ok(handlers.get('get-settings')({ sender: settingsWindow }).relay);
});

test('the renderer receives and animates a remote cuddle even if reading appearance fails', async () => {
  let listener;
  let animations = 0;
  let picks = 0;
  const warnings = [];
  const context = vm.createContext({
    window: {
      addEventListener() {},
      pet: {
        onCommand(cb) { listener = cb; },
        getPetSettings() { return Promise.reject(new Error('settings unavailable')); },
      },
    },
    brain: { pick() { picks++; }, remotePet() { animations++; } },
    layout() {},
    sound: { muted: false },
    console: { warn(...args) { warnings.push(args); } },
  });
  const completion = vm.runInContext(bootCode + '\nboot();', context, { filename: 'renderer/app.js' });
  assert.equal(typeof listener, 'function');
  listener({ cmd: 'remote-cuddle' });
  await completion;
  listener({ cmd: 'remote-cuddle' });
  assert.equal(animations, 2);
  assert.equal(picks, 1);
  assert.equal(warnings.length, 1);
});

test('refreshing a pending invite replaces the shown code without requiring a device token in the response', async () => {
  const handlers = new Map();
  const settingsWindow = {};
  const pairId = 'a'.repeat(32);
  const deviceToken = 'b'.repeat(43);
  const relayUrl = 'https://test.workers.dev';
  const inviteExpiresAt = Date.now() + 1_800_000;
  let refreshed = { pairId, inviteCode: '123456ABCDEFGHJKMNPQRSTVW0', inviteExpiresAt, pairComplete: false };
  const context = vm.createContext({
    require(name) {
      if (name === 'electron') return {
        app: { requestSingleInstanceLock: () => true, whenReady: () => ({ then() {} }), on() {} },
        ipcMain: { on() {}, handle(name, fn) { handlers.set(name, fn); } },
        safeStorage: { isEncryptionAvailable: () => true },
      };
      if (name === 'electron-updater') return { autoUpdater: {} };
      return require(name);
    },
    console, __dirname: root, settingsWindow, AbortSignal,
    initial: { pairId, deviceToken, relayUrl, inviteCode: '0'.repeat(26), inviteExpiresAt, pairComplete: false },
    fetch: async (url, request) => {
      assert.equal(url, relayUrl + '/v1/pair/refresh');
      assert.deepEqual(JSON.parse(request.body), { pairId, deviceToken });
      return { ok: true, json: async () => refreshed };
    },
  });
  vm.runInContext(mainSource, context, { filename: 'main.js' });
  vm.runInContext('settingsWin = { isDestroyed: () => false, webContents: settingsWindow }; cuddleCredential = initial; saveCuddleCredential = (next) => { cuddleCredential = next; }; publishCuddleState = () => {};', context);
  const refresh = handlers.get('cuddle-create-invite');
  const event = { sender: settingsWindow };
  const result = await refresh(event, relayUrl);
  assert.equal(result.inviteText.split('\n').at(-1).replace(/\s/g, ''), refreshed.inviteCode);
  assert.equal(result.relay.inviteExpiresAt, inviteExpiresAt);
  assert.equal(vm.runInContext('cuddleCredential.deviceToken', context), deviceToken);

  refreshed = { ...refreshed, pairId: 'c'.repeat(32), inviteCode: '1'.repeat(26) };
  await assert.rejects(refresh(event, relayUrl), /配对编号不匹配/);
  assert.equal(vm.runInContext('cuddleCredential.pairId', context), pairId);
});

test('pairing status sits directly under the invitation and copying leaves that status visible', async () => {
  const settings = readFileSync(join(root, 'renderer', 'settings.html'), 'utf8');
  assert.match(settings, /<output id="inviteCodeOnly" aria-label="配对码"><\/output>/);
  assert.match(settings, /请完整复制，无需删除任何文字/);
  assert.match(settings, /id="inviteCodeOnly"[\s\S]+?<\/div>\s*<\/div>\s*<\/div>\s*<div [^>]*id="cuddleStatus"/);
  assert.match(settings, /<details id="manualInvite" hidden>[\s\S]+?id="inviteOut"/);

  const invite = 'Aria贴贴配对\nhttps://test.workers.dev\n123456 789ABC DEFGHJ KMNPQR ST';
  const nodes = {
    '#inviteOut': { value: invite },
    '#cuddleStatus': { textContent: '等待对方加入' },
    '#inviteCopyStatus': { textContent: '' },
    '#copyInvite': { disabled: false, addEventListener(_, fn) { this.click = fn; } },
  };
  const start = settings.indexOf("  $('#copyInvite').addEventListener");
  const end = settings.indexOf("  $('#joinInvite').addEventListener", start);
  let clipboard;
  vm.runInNewContext(settings.slice(start, end), {
    $: (selector) => nodes[selector],
    window: { pet: { async copyText(value) { clipboard = value; } } },
  });
  await nodes['#copyInvite'].click();
  assert.equal(clipboard, invite);
  assert.equal(nodes['#cuddleStatus'].textContent, '等待对方加入');
  assert.match(nodes['#inviteCopyStatus'].textContent, /已完整复制/);
});

test('the paired device list distinguishes peer offline from unknown while disconnected', () => {
  const settings = readFileSync(join(root, 'renderer', 'settings.html'), 'utf8');
  const start = settings.indexOf('  function renderPairRoster(');
  const end = settings.indexOf('  function render()', start);
  const nodes = { '#pairRoster': {}, '#pairLocalStatus': { dataset: {} }, '#pairPeerStatus': { dataset: {} } };
  const render = vm.runInNewContext(settings.slice(start, end) + '\nrenderPairRoster', { $: (selector) => nodes[selector] });
  const check = (status, peerOnline, sync, localLabel, peerLabel) => {
    render({ pairState: 'paired', status, peerOnline }, sync);
    assert.equal(nodes['#pairRoster'].hidden, false);
    assert.equal(nodes['#pairLocalStatus'].textContent, localLabel);
    assert.equal(nodes['#pairPeerStatus'].textContent, peerLabel);
  };
  render({ pairState: 'pending' }, true);
  assert.equal(nodes['#pairRoster'].hidden, true);
  check('connected', true, true, '在线', '在线');
  check('connected', false, true, '在线', '离线');
  check('connecting', false, true, '连接中', '暂无法确认');
  check('connected', true, false, '同步已暂停', '暂无法确认');
  check('error', true, true, '连接异常', '暂无法确认');
  render({ pairState: 'unpaired' }, true);
  assert.equal(nodes['#pairRoster'].hidden, true);
});

test('the pet renderer can connect only to the official encrypted pairing relay', () => {
  const index = readFileSync(join(root, 'renderer', 'index.html'), 'utf8');
  assert.equal(index.match(/\bconnect-src\s+([^;"]+)/)?.[1]?.trim(),
    'wss://aria-cuddle-relay.xiexy2hi.workers.dev');
});

test('Windows tray double-click opens settings without toggling the cat', () => {
  const { EventEmitter } = require('node:events');
  class Tray extends EventEmitter { setToolTip() {} setContextMenu(items) { this.items = items; } }
  const app = new EventEmitter();
  Object.assign(app, {
    requestSingleInstanceLock: () => true,
    whenReady: () => ({ then() {} }),
    isReady: () => true,
  });
  const ctx = vm.createContext({
    console, __dirname: root,
    require(name) {
      if (name === 'electron') return {
        app, Tray, Menu: { buildFromTemplate: (items) => items },
        ipcMain: { on() {}, handle() {} },
        nativeImage: { createFromPath: () => ({ isEmpty: () => false }) },
      };
      if (name === 'electron-updater') return { autoUpdater: {} };
      return require(name);
    },
  });
  vm.runInContext(mainSource, ctx);
  const tray = vm.runInContext(
    'let opened = 0; let toggled = 0; openSettings = () => opened++; toggleVisible = () => toggled++; buildTray(); tray;', ctx);
  tray.emit('click');
  tray.emit('double-click');
  assert.equal(vm.runInContext('opened', ctx), 1);
  assert.equal(vm.runInContext('toggled', ctx), 0);
  tray.items.find((item) => item.label === '显示 / 隐藏').click();
  assert.equal(vm.runInContext('toggled', ctx), 1);
  app.emit('second-instance', {}, ['Aria.exe', '--aria-background']);
  app.emit('second-instance', {}, ['Aria.exe', '--updated']);
  app.emit('second-instance', {}, ['Aria.exe', '--aria-pair-test']);
  assert.equal(vm.runInContext('opened', ctx), 1);
  app.emit('second-instance', {}, ['Aria.exe']);
  assert.equal(vm.runInContext('opened', ctx), 2);
});

test('the settings header identifies the installed build, and version metadata agrees', () => {
  const html = readFileSync(join(root, 'renderer', 'settings.html'), 'utf8');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  assert.match(pkg.version, /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.match(html, /<header>[\s\S]*?id="ver">当前版本：加载中…<\/span>[\s\S]*?<\/header>/);
  const code = html.split('\n').find((line) => line.includes("$('#ver').textContent"));
  const el = {};
  vm.runInNewContext(code, { $: () => el, state: { version: pkg.version, packaged: true } });
  assert.equal(el.textContent, `当前版本：v${pkg.version}`);
});

test('Windows packaging and the tray use the same transparent Aria avatar', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.build.win.icon, 'assets/aria-avatar.png');
  assert.match(mainSource, /'assets', 'aria-avatar\.png'/);
  assert.match(mainSource, /nativeImage\.createFromPath\(ARIA_ICON\)/);
  const png = readFileSync(join(root, pkg.build.win.icon));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 256);
  assert.equal(png.readUInt32BE(20), 256);
  assert.equal(png[25], 6); // RGBA
});
