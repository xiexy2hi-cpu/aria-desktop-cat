const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {EventEmitter} = require('node:events');
const vm = require('node:vm');
const root = join(__dirname, '..');
const read = file => readFileSync(join(root, file), 'utf8');

test('tray local pet and double-cat demonstration never send; explicit remote signals still send', () => {
  const local = [], remote = [], cancellations = [];
  const source = read('renderer/app.js');
  const renderer = vm.createContext({
    brain: {pet: () => local.push('pet'), cuddle: () => local.push('cuddle')},
    clicks: {cancel: () => cancellations.push(true)},
    sendLocalCuddle: () => remote.push('ordinary')
  });
  vm.runInContext(source.slice(source.indexOf('function handleCommand('), source.indexOf('async function boot()')), renderer);
  const handleCommand = vm.runInContext('handleCommand', renderer);
  class Tray extends EventEmitter {
    setToolTip() {}
    setContextMenu(menu) { this.items = menu; }
  }
  const app = new EventEmitter();
  Object.assign(app, {requestSingleInstanceLock: () => true, whenReady: () => ({then(){}}), isReady: () => true});
  const main = vm.createContext({
    console, __dirname: root,
    require(name) {
      if (name === 'electron') return {
        app, Tray, Menu: {buildFromTemplate: items => items},
        ipcMain: {on(){},handle(){}},
        nativeImage: {createFromPath: () => ({isEmpty: () => false})}
      };
      if (name === 'electron-updater') return {autoUpdater:{}};
      return require(name);
    },
    desktop: {isDestroyed: () => false,webContents: {
      send(channel, payload) { assert.equal(channel, 'cmd'); handleCommand(payload); }
    }},
    recordRemote: (test, signal) => remote.push([test,signal])
  });
  vm.runInContext(read('main.js'), main);
  const tray = vm.runInContext('win=desktop; trySendCuddle=recordRemote; buildTray(); tray;', main);
  for (const label of ['摸摸它','二丫和黑猫贴贴']) {
    const item = tray.items.find(item => item.label === label);
    assert.ok(item, 'Missing actual tray action: '+label);
    item.click();
  }
  assert.deepEqual(local, ['pet','cuddle']);
  assert.equal(cancellations.length, 2);
  assert.deepEqual(remote, []);
  const menu = tray.items.find(item => item.label === '贴贴暗号');
  assert.ok(menu);
  for (const item of menu.submenu) item.click();
  assert.deepEqual(remote, [[false,'miss-you'],[false,'cheer'],[false,'goodnight']]);
});

test('production code does not expose the isolated tray test hook', () => {
  for (const file of ['main.js','preload.js']) assert.doesNotMatch(read(file),/qa-local-tray-action|qaLocalTrayAction/);
});
