const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve,join} = require('node:path');
const vm = require('node:vm');
const {normalizeNest,shouldShowPet,coversPrimaryMonitor,makeForegroundFullscreenProbe} = require('../desktop-nest.cjs');
const root = resolve(__dirname,'..');

test('edge drops anchor to the correct side and preserve ordinary taskbar-area drags', async () => {
  const {edgeDrop,nestWorld} = await import('../renderer/nest.mjs');
  assert.deepEqual(edgeDrop(25,25,1600,900,66),{edge:'left',position:0.028});
  assert.deepEqual(edgeDrop(1580,875,1600,900,66),{edge:'right',position:0.972});
  assert.deepEqual(edgeDrop(400,8,1600,900,66),{edge:'top',position:0.25});
  assert.deepEqual(edgeDrop(1200,890,1600,900,66),{edge:'bottom',position:0.75});
  assert.equal(edgeDrop(1200,854,1600,900,66),null);
  assert.equal(edgeDrop(600,400,1600,900,66),null);
  const saved = JSON.parse(JSON.stringify(edgeDrop(25,25,1600,900,66)));
  assert.equal(nestWorld(saved,8,900,66).x,-8);
  assert.equal(nestWorld(saved,12,1000,82).x,-12);
  assert.ok(nestWorld(saved,12,1000,82).y>8);
  assert.equal(nestWorld({edge:'bottom',position:0.75},12,1000,82).y,0);
});

test('fullscreen suppression honors manual intent and ignores nonprimary displays', () => {
  assert.equal(shouldShowPet(true,true,true),false);
  assert.equal(shouldShowPet(true,true,false),true);
  assert.equal(shouldShowPet(false,true,false),false);
  assert.equal(shouldShowPet(false,false,true),false);
  assert.equal(shouldShowPet(true,false,true),true);
  const full = {left:-1920,top:0,right:0,bottom:1080};
  const monitor = {dwFlags:1,rcMonitor:full};
  assert.equal(coversPrimaryMonitor(full,monitor),true);
  assert.equal(coversPrimaryMonitor({...full,bottom:1034},monitor),false);
  assert.equal(coversPrimaryMonitor(full,{...monitor,dwFlags:0}),false);
  assert.equal(coversPrimaryMonitor({...full,left:-1917},monitor),false);
});

test('Win32 probe detects actual fullscreen bounds, not ordinary maximized apps or the desktop shell', () => {
  const hwnd = Symbol('window'), mon = Symbol('monitor');
  const rect = {left:0,top:0,right:1920,bottom:1080};
  const data = {pid:43, classname:'GameWindow', zoomed:false, style:0, monitor:1, bounds:rect};
  const methods = {
    GetForegroundWindow:()=>hwnd,
    GetWindowThreadProcessId:(h,ptr)=>{assert.equal(h,hwnd);ptr[0]=data.pid;return 1},
    GetClassNameW:(_,buf)=>{buf.write(data.classname,0,'utf16le');return data.classname.length},
    MonitorFromWindow:()=>mon,
    GetMonitorInfoW:(m,out)=>{assert.equal(m,mon);assert.equal(out.cbSize,40);out.rcMonitor=rect;out.dwFlags=data.monitor;return 1},
    IsZoomed:()=>data.zoomed,
    GetWindowLongPtrW:()=>BigInt(data.style),
    DwmGetWindowAttribute:(_,id,out)=>{assert.equal(id,9);Object.assign(out,data.bounds);return 0},
    GetWindowRect:()=>{throw Error('not needed')},
  };
  const ffi = { load:()=>({func:(_,name)=>methods[name]}), opaque:()=>null, pointer:()=>null,
    out:()=>null, inout:()=>null, struct:name=>name, sizeof:type=>type.endsWith('MONITORINFO')?40:16 };
  const probe = makeForegroundFullscreenProbe({platform:'win32',pid:42,bind:()=>ffi});
  assert.equal(probe(),true);
  data.bounds={...rect,bottom:1040};assert.equal(probe(),false);
  data.bounds=rect;data.zoomed=true;data.style=0x00c00000;assert.equal(probe(),false);
  data.style=0;assert.equal(probe(),true);
  data.classname='WorkerW';assert.equal(probe(),false);
  data.classname='GameWindow';data.pid=42;assert.equal(probe(),false);
  data.pid=43;data.monitor=0;assert.equal(probe(),false);
  assert.equal(makeForegroundFullscreenProbe({platform:'linux',bind(){throw Error('must not load')} }),null);
});

test('nest records are validated and round-trip via settings through a renderer restart', () => {
  const listeners = new Map(), handlers = new Map();
  const persisted = {};
  const pet = {mainFrame:{},send(){}};
  const settings = {mainFrame:{},send(){}};
  let shown = false, shows = 0;
  const overlay = {isDestroyed:()=>false, isVisible:()=>shown, webContents:pet,
    hide(){shown=false},showInactive(){shown=true;shows++}};
  function instance() {
    const context = vm.createContext({
      __dirname:root, console, overlay, qaSettings:settings, setTimeout,clearTimeout,
      require(n) {
        if(n==='node:fs') return {mkdirSync(){},writeFileSync:(p,v)=>{persisted[p]=v},readFileSync:p=>{if(p in persisted)return persisted[p];throw Error('not found')}};
        if(n==='electron-updater')return {autoUpdater:{}};
        if(n==='electron')return {
          app:{requestSingleInstanceLock:()=>true,whenReady:()=>({then(){}}),on(){},getPath:()=>root},
          ipcMain:{on:(n,f)=>listeners.set(n,f),handle:(n,f)=>handlers.set(n,f)},
        };
        return require(n);
      },
    });
    vm.runInContext(readFileSync(join(root,'main.js'),'utf8'),context);
    vm.runInContext('win=overlay; settingsWin={isDestroyed:()=>false,webContents:qaSettings}; petWindowReady=true; loadSettings();',context);
    return context;
  }
  let ctx = instance();
  listeners.get('desktop-nest-place')({sender:settings,senderFrame:settings.mainFrame},{edge:'top',position:0.8});
  assert.deepEqual(persisted,{});
  const sender = {sender:pet,senderFrame:pet.mainFrame};
  listeners.get('desktop-nest-place')(sender,{edge:'sideways',position:0.7});
  assert.deepEqual(persisted,{});
  listeners.get('desktop-nest-place')(sender,{edge:'top',position:0.75234, extra:'ignored'});
  const state = JSON.parse(Object.values(persisted)[0]);
  assert.deepEqual(state.nest,{edge:'top',position:0.752});
  ctx=instance();
  assert.deepEqual(JSON.parse(JSON.stringify(handlers.get('get-pet-settings')(sender).nest)),state.nest);
  assert.equal(handlers.get('get-pet-settings')(sender).nestOccupied,true);
  listeners.get('desktop-nest-place')({sender:settings,senderFrame:settings.mainFrame},state.nest,false);
  assert.equal(handlers.get('get-pet-settings')(sender).nestOccupied,true);
  listeners.get('desktop-nest-place')(sender,state.nest,false);
  ctx=instance();
  assert.equal(handlers.get('get-pet-settings')(sender).nestOccupied,false);
  assert.deepEqual(JSON.parse(JSON.stringify(handlers.get('get-pet-settings')(sender).nest)),state.nest);
  vm.runInContext('fullscreenProbe=()=>true;updateFullscreen();',ctx);
  assert.equal(shown,false);
  vm.runInContext('fullscreenProbe=()=>false;updateFullscreen();',ctx);
  assert.equal(shown,true);
  vm.runInContext('toggleVisible();fullscreenProbe=()=>true;updateFullscreen();fullscreenProbe=()=>false;updateFullscreen();',ctx);
  assert.equal(shown,false);assert.equal(shows,1);
  assert.equal(normalizeNest({edge:'none',position:0.5}),null);
});
