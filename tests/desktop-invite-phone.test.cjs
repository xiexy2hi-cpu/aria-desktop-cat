const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const root=path.resolve(__dirname,'..');
const source=readFileSync(path.join(root,'main.js'),'utf8');
const startCode=readFileSync(path.join(root,'renderer','app.js'),'utf8');
const valid={pairId:'a'.repeat(32),deviceToken:'b'.repeat(43),inviteCode:'C'.repeat(26),inviteExpiresAt:Date.now()+60000};
function bridge({write=()=>{},request=async()=>valid}={}) {
  const handles=new Map(), paths=[];
  const web={mainFrame:{},send(){}};
  const settingsWeb={send(){}};
  const desktop={sender:web,senderFrame:web.mainFrame};
  const settings={sender:settingsWeb};
  const c=vm.createContext({
    console, __dirname:root, Date, URL, Promise, web, settingsWeb,
    require(n){
      if(n==='electron')return{
        app:{requestSingleInstanceLock:()=>true,whenReady:()=>({then(){}}),on(){},isPackaged:false},
        clipboard:{writeText:write},
        safeStorage:{isEncryptionAvailable:()=>true},
        ipcMain:{on(){},handle(k,v){handles.set(k,v)}},
      };
      if(n==='electron-updater')return{autoUpdater:{}};
      return require(n);
    },
    readRelay:async (origin,route,body)=>{paths.push({origin,route});return request(origin,route,body)},
  });
  vm.runInContext(source,c);
  vm.runInContext(`win={webContents:web,isDestroyed:()=>false};settingsWin={webContents:settingsWeb,isDestroyed:()=>false};
    relayPost=readRelay;getInstallationId=()=> '0'.repeat(32);
    saveCuddleCredential=v=>{cuddleCredential=v;publishCuddleState()};`,c);
  return {c,handles,paths,desktop,settings,call:()=>handles.get('desktop-copy-pair-invite')(desktop)};
}
test('the phone generates once, copies the whole invitation, and safely reuses it',async()=>{
  const writes=[];
  const x=bridge({write:s=>writes.push(s)});
  assert.equal((await x.call()).status,'copied');
  assert.equal((await x.call()).status,'copied');
  assert.equal(x.paths.length,1);
  assert.equal(x.paths[0].route,'/v1/pair/create');
  assert.equal(writes[0], 'Aria贴贴配对\nhttps://aria-cuddle-relay.xiexy2hi.workers.dev\nCCCCCC CCCCCC CCCCCC CCCCCC CC');
  assert.deepEqual(writes,[writes[0],writes[0]]);
  vm.runInContext('cuddleCredential.inviteExpiresAt=1',x.c);
  assert.equal((await x.call()).status,'copied');
  assert.equal(x.paths[1].route,'/v1/pair/refresh');
});
test('rejects non-pet frames, never resets an active pair, and never reports a failed write as success',async()=>{
  const x=bridge({write:()=>{throw new Error('clipboard locked')}});
  await assert.rejects(x.handles.get('desktop-copy-pair-invite')(x.settings),/只能从桌面猫/);
  await assert.rejects(x.handles.get('desktop-copy-pair-invite')({...x.desktop,senderFrame:{}}),/只能从桌面猫/);
  assert.equal((await x.call()).status,'copy-failed');
  vm.runInContext('cuddleCredential.pairComplete=true',x.c);
  assert.equal((await x.call()).status,'paired');
  assert.equal(x.paths.length,1);
});
test('rapid phone clicks cannot double-create, and offline attempts never write the clipboard',async()=>{
  let fail;
  const x=bridge({write:()=>assert.fail('no text should be written'),request:()=>new Promise((_,rej)=>fail=rej)});
  const first=x.call();
  assert.equal((await x.call()).status,'busy');
  fail(new Error('offline'));
  assert.equal((await first).status,'create-failed');
  assert.equal(x.paths.length,1);
});
test('desktop copy is a dedicated hit target rather than a cat drag or a pat',()=>{
  assert.match(startCode,/e\.button !== 0 \|\| phoneHit\(e\.clientX, e\.clientY\) \|\| !catHit/);
  assert.match(startCode,/copied: '配对码已复制好了，喵！'/);
});
