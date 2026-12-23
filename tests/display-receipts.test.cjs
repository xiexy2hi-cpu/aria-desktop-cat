const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const vm = require('node:vm');
const root = resolve(__dirname, '..');
const main = readFileSync(join(root, 'main.js'), 'utf8');
const appCode = readFileSync(join(root, 'renderer', 'app.js'), 'utf8');

function runMain() {
  const handlers = new Map();
  const outcomes = [];
  let visible = true, fullscreen = false;
  const callbacks = new Set();
  const pet = { mainFrame: {}, send(name, value) { outcomes.push([name, {...value}]); } };
  const window = { isDestroyed: () => false, isVisible: () => visible,
    webContents: pet, hide() { visible = false; }, showInactive() { visible = true; } };
  const app = { requestSingleInstanceLock: () => true, whenReady: () => ({then() {}}), on() {}, isPackaged: false };
  const ipcMain = { handle() {}, on(name, handler) { handlers.set(name, handler); } };
  const context = vm.createContext({
    require(name) {
      if (name === 'electron') return {app, ipcMain};
      if (name === 'electron-updater') return {autoUpdater: {}};
      return require(name);
    }, __dirname:root, console, window,
    probe: () => fullscreen,
    setTimeout(fn) { callbacks.add(fn); return fn; },
    clearTimeout(fn) { callbacks.delete(fn); },
  });
  vm.runInContext(main, context, {filename:'main.js'});
  vm.runInContext('win=window; petWindowReady=true; fullscreenProbe=probe; settings.hideWhenFullscreen=true;',context);
  const base = {sender:pet,senderFrame:pet.mainFrame};
  const receive = (id, sentAt = Date.now()) => handlers.get('cuddle-relay-event')(base,{type:'cuddle', id, sentAt, signal:'cheer'});
  return { outcomes, receive, setHidden() { visible = false; },
    setFullscreen() { fullscreen = true; },
    confirm(id,...rest) { handlers.get('confirm-cuddle-render')(base,id,...rest); },
    timeout() { for (const fn of [...callbacks]) fn(); }
  };
}

for (const reason of ['manual hidden','fullscreen before poll']) {
  test('native visibility refuses an incoming touch '+reason,()=>{
    const harness = runMain();
    (reason==='manual hidden' ? harness.setHidden : harness.setFullscreen)();
    const id='a'.repeat(24);harness.receive(id);
    assert.deepEqual(harness.outcomes,[['cuddle-relay-send',{type:'cuddle-not-rendered',id}]]);
    harness.confirm(id,true); assert.equal(harness.outcomes.length,1);
  });
}
test('valid render must be from the actual awaited receipt, at a still visible window; duplicates do not send',()=>{
  const first=runMain();
  const id='b'.repeat(24);
  first.receive(id, Date.now() - 10_000); // small receiver clock skew within existing freshness checks
  first.confirm('c'.repeat(24),true);
  first.confirm(id,true);
  first.confirm(id,true);
  assert.deepEqual(first.outcomes.map(([name,value])=>[name,value.type||value.cmd]),[
    ['cmd','remote-cuddle'], ['cuddle-relay-send','cuddle-rendered']
  ]);
  const race=runMain();
  race.receive(id);race.setFullscreen();race.confirm(id,true);
  assert.equal(race.outcomes[1][1].type,'cuddle-not-rendered');
  const timedOut=runMain();
  timedOut.receive(id);timedOut.timeout();timedOut.confirm(id,true);
  assert.equal(timedOut.outcomes[1][1].type,'cuddle-not-rendered');
  assert.equal(timedOut.outcomes.length,2);
});

test('renderer only sends positive confirmation after a genuine visible frame',()=>{
  const markers = ['visible', 'hidden', 'loaded-no-texture', 'lost-context', 'bad-render'];
  for(const marker of markers){
    const confirmations=[], steps=[];
    const brain={state:'cuddle',silent:false,update() {}};
    const c=vm.createContext({
      clock:{getDelta:()=>0.01}, performance:{now:()=>1000}, interactive:false,
      brain, keepNearNest() {}, cat:{root:{visible:true},ready:true,
        loadError:null,quad:{material:{map:marker==='loaded-no-texture'?null:{}}},applyPose(){}},
      lastSilent:false, scene:{},camera:{}, renderer:{
        render() {steps.push('frame'); if(marker==='bad-render') throw Error('renderer');},
        getContext(){return {isContextLost:()=>marker==='lost-context'}},
      }, grab:null, nestAt:null, incomingReceipts:new Set(['a']),
      document:{visibilityState:marker==='hidden'?'hidden':'visible'},
      window:{pet:{confirmCuddleRender(id,rendered){steps.push('confirmation');confirmations.push([id,rendered]);}}},
      tickBubbleLayout(){}, refreshPointerInteraction(){}, requestAnimationFrame(){},updatePhoneAffordance(){},
      tickDesktopPairOverlay(){},updateDesktopPairOverlay(){}, updateDesktopPair(){}, updateSignalMenu(){},
    });
    const start=appCode.indexOf('function frame()');
    const stop=appCode.indexOf('// One narrow, one-shot cursor sample', start);
    const excerpt=appCode.slice(start,stop);
    if(marker==='bad-render') assert.throws(()=>vm.runInContext(excerpt+'\nframe();',c),/renderer/);
    else vm.runInContext(excerpt+'\nframe();',c);
    if(marker==='visible') {
      assert.deepEqual(confirmations,[['a',true]]);
      assert.deepEqual(steps,['frame','confirmation']);
    } else if(marker==='hidden'||marker==='lost-context') assert.deepEqual(confirmations,[['a',false]]);
    else assert.deepEqual(confirmations,[]);
  }
});
