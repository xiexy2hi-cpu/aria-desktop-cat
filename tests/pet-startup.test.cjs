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
    console, pet, settingsWindow,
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
