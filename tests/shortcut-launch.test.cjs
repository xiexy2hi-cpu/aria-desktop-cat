const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = readFileSync(path.join(root, 'main.js'), 'utf8');

function launch(args, { packaged = true } = {}) {
  let ready = false, readyCallback;
  const windows = [];
  const app = new EventEmitter();
  Object.assign(app, {
    requestSingleInstanceLock: () => true,
    whenReady: () => ({ then(fn) { readyCallback = fn; } }),
    isReady: () => ready,
    isPackaged: packaged,
  });
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.visible = options.show;
      this.destroyed = false;
      this.minimized = false;
      this.focusCount = 0;
      this.restoreCount = 0;
      windows.push(this);
    }
    setMenu() {}
    loadFile(file) { this.file = file; }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return this.minimized; }
    isVisible() { return this.visible; }
    show() { this.visible = true; }
    focus() { ++this.focusCount; }
    restore() { this.minimized = false; ++this.restoreCount; this.show(); }
  }
  const ctx = vm.createContext({
    console, __dirname: root, process: { argv: args, env: {} },
    require(name) {
      if (name === 'electron') return {
        app, BrowserWindow, screen: { on() {} },
        ipcMain: { on() {}, handle() {} },
      };
      if (name === 'electron-updater') return { autoUpdater: {} };
      return require(name);
    },
  });
  vm.runInContext(source, ctx, { filename: 'main.js' });
  vm.runInContext(
    'loadSettings = () => {}; loadCuddleCredential = () => {}; startFullscreenWatch = () => {}; createWindow = () => {}; buildTray = () => {}; applyLoginItem = () => {}; setupUpdater = () => {};', ctx);
  return {
    windows,
    start() { ready = true; readyCallback(); },
    repeat(args) { app.emit('second-instance', {}, args); },
  };
}

test('installed icon opens Settings on cold launch and reuses one visible Settings window on subsequent launches', () => {
  const { windows, start, repeat } = launch(['Aria.exe']);
  start();
  assert.equal(windows.length, 1);
  assert.ok(windows[0].file.endsWith('settings.html'));
  windows[0].emit('ready-to-show');
  repeat(['Aria.exe']);
  assert.equal(windows.length, 1);
  assert.equal(windows[0].focusCount, 1);
  windows[0].minimized = true;
  windows[0].visible = false;
  repeat(['Aria.exe']);
  assert.equal(windows[0].restoreCount, 1);
  assert.equal(windows[0].focusCount, 2);
  windows[0].destroyed = true;
  windows[0].emit('closed');
  repeat(['Aria.exe']);
  assert.equal(windows.length, 2);
});

test('isolated trial desktop shortcut can open Settings without disrupting silent background or updater launches', () => {
  const base = ['Aria.exe', '--aria-pair-test', '--user-data-dir=C:/Aria/trial'];
  const explicit = [...base, '--aria-open-settings'];
  const silent = launch(base);
  silent.start();
  silent.repeat(base);
  assert.equal(silent.windows.length, 0);
  silent.repeat(explicit);
  assert.equal(silent.windows.length, 1);
  silent.windows[0].emit('ready-to-show');
  silent.repeat(explicit);
  assert.equal(silent.windows[0].focusCount, 1);
  assert.equal(silent.windows.length, 1);
  const cold = launch(explicit);
  cold.start();
  assert.equal(cold.windows.length, 1);
  for (const flag of ['--aria-background', '--updated']) {
    const background = launch([...explicit, flag]);
    background.start();
    background.repeat([...explicit, flag]);
    assert.equal(background.windows.length, 0);
  }
});

test('explicit repeat during app initialization opens Settings once when ready', () => {
  const trial = ['Aria.exe', '--aria-pair-test'];
  const l = launch([...trial, '--aria-background']);
  l.repeat(trial);
  l.repeat([...trial, '--aria-open-settings']);
  l.repeat([...trial, '--aria-open-settings']);
  assert.equal(l.windows.length, 0);
  l.start();
  assert.equal(l.windows.length, 1);
});
