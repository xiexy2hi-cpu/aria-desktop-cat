// Only run on the ephemeral Windows GitHub Actions QA runner.
// Seed real pairs with the installed 0.4.0 application, then verify them
// after the in-place NSIS upgrade to the new installed application.
// The Worker and both Windows accounts/profiles stay the same.
import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {join,resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';

assert.equal(process.platform,'win32');
assert.equal(process.env.GITHUB_ACTIONS,'true','Never run against a user PC');
assert.ok(new Set(['refs/heads/test/aria-041-polish','refs/heads/test/aria-gesture-1229']).has(process.env.REF_FOR_LOOPBACK),'Wrong QA branch');
const [phase,exeArg,version,rootArg]=process.argv.slice(2);
assert.ok(['seed','verify'].includes(phase));
assert.ok(version && exeArg && rootArg);
const root=resolve(rootArg),exe=resolve(exeArg),runnerTemp=resolve(process.env.RUNNER_TEMP);
for(const p of [root,exe]){
  const r=relative(runnerTemp,p);
  assert.ok(r && !r.startsWith('..') && !/^[a-z]:/i.test(r),'QA path must stay under RUNNER_TEMP');
}
assert.ok(existsSync(exe),'Installed executable missing');
mkdirSync(root,{recursive:true});
const fixture=join(root,'upgrade-fixtures.json');
const defaults=['desktop-cat','Aria'].map(n=>join(process.env.APPDATA,n));
const cases=[
  {name:'free',profiles:[null,join(root,'free-peer')],unlock:false},
  {name:'unlocked',profiles:[join(root,'unlock-source'),join(root,'unlock-peer')],unlock:true},
];
const hash=p=>createHash('sha256').update(readFileSync(p)).digest('hex');
const names=['cuddle-credential.bin','installation-id'];
const filesExist=p=>names.every(n=>existsSync(join(p,n)));
const snapshotFiles=p=>{
  assert.ok(filesExist(p),'Pair credential or stable installation identity missing');
  assert.match(readFileSync(join(p,'installation-id'),'utf8').trim(),/^[a-f0-9]{32}$/);
  assert.match(readFileSync(join(p,'cuddle-credential.bin'),'utf8').trim(),/^[A-Za-z0-9+/]+={0,2}$/);
  return Object.fromEntries(names.map(n=>[n,hash(join(p,n))]));
};
function defaultProfile(){
  const found=defaults.filter(filesExist);
  assert.equal(found.length,1,'Expected only one actual default Electron profile');
  return found[0];
}
const portList=[9261,9262];
const LOOPBACK='http://127.0.0.1:8791';
const active=new Set();
async function until(fn,label,ms=20000){
  const end=Date.now()+ms; let last;
  while(Date.now()<end){
    try{const value=await fn();if(value)return value;}catch(error){last=error.message;}
    await sleep(80);
  }
  throw Error(label+(last?' | '+last:''));
}
async function connect(port,page) {
  const target=await until(async()=>{
    const list=await (await fetch('http://127.0.0.1:'+port+'/json',{signal:AbortSignal.timeout(1500)})).json();
    return list.find(t=>t.type==='page'&&t.url.endsWith('/renderer/'+page+'.html'));
  },'Missing packaged app page '+page,40000);
  const ws=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true});});
  let next=0;const pending=new Map();
  ws.addEventListener('message',e=>{
    const packet=JSON.parse(e.data),p=pending.get(packet.id);
    if(!p)return;
    clearTimeout(p.timer);pending.delete(packet.id);
    if(packet.error)p.reject(Error(packet.error.message));else p.resolve(packet.result);
  });
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++next,timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timed out'));},5000);
    pending.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}));
  });
  const evaluate=async expression=>{
    const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
    return r.result.value;
  };
  return {evaluate,close:()=>ws.close()};
}
async function launch(profile,port){
  // For A in the first pair use Electron's real default userData path:
  // no --user-data-dir. The peer needs a separate profile for two clients.
  const args=['--aria-pair-test','--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port='+port,...(profile?['--user-data-dir='+profile]:[])];
  const proc=spawn(exe,args,{stdio:'ignore',windowsHide:false,env:{...process.env,ARIA_DEBUG_SETTINGS:'1'}});
  const client={proc};active.add(client);
  proc.on('error',()=>{});
  try{
    client.s=await connect(port,'settings');
    client.p=await connect(port,'index');
    const actual=await until(()=>client.s.evaluate('state?.version'),'Settings failed to load');
    assert.equal(actual,version,'Wrong executable version (upgrade not actually installed)');
    const state=await client.s.evaluate('({packaged:state.packaged, relayUrl:state.relay?.relayUrl})');
    assert.equal(state.packaged,true);
    assert.equal(state.relayUrl,LOOPBACK,'Refuse any non-loopback connection');
    await until(()=>client.p.evaluate('Boolean(window.__pet?.cat.ready && !window.__pet?.cat.loadError)'),'Cat sprites not ready');
    await client.s.evaluate(`(() => {
      const advanced=document.getElementById('moreSettings');
      if(advanced)advanced.open=true;
      const hide=document.getElementById('hideWhenFullscreen');
      if(hide?.checked)hide.click();
      document.getElementById('show').click();
    })()`);
    await until(()=>client.s.evaluate('state.hideWhenFullscreen===false'),'Fullscreen hiding not disabled');
    await until(()=>client.p.evaluate("document.visibilityState==='visible'"),'Receiving application is not visible');
    return client;
  }catch(error){await stop(client,false);throw error;}
}
async function stop(client,requireClean=true){
  let clean=false;
  try{
    if(client.proc.exitCode===null){
      // Same main-process quit path as user's Settings button, with no reset.
      await client.s?.evaluate("document.getElementById('quit').click()").catch(()=>{});
      const untilExit=Date.now()+8000;
      while(client.proc.exitCode===null&&Date.now()<untilExit)await sleep(100);
    }
    clean=client.proc.exitCode===0;
    if(client.proc.exitCode===null){
      try{execFileSync('taskkill',['/PID',String(client.proc.pid),'/T','/F'],{stdio:'ignore'});}catch{}
      const end=Date.now()+5000;
      while(client.proc.exitCode===null&&Date.now()<end)await sleep(100);
    }
  }finally{
    client.s?.close();client.p?.close();active.delete(client);
  }
  if(requireClean)assert.ok(clean,'Aria did not exit normally before the upgrade');
}
const getRelay=c=>c.s.evaluate('state.relay');
async function ready(a,b,count,unlocked){
  for(const c of [a,b]){
    const r=await until(async()=>{
      const s=await getRelay(c);
      return s?.paired===true&&s.pairState==='paired'&&s.status==='connected'&&s.peerOnline===true
        && s.trialUsed===count&&s.unlocked===unlocked
        && s.trialLimit===10&&s.trialRemaining===(unlocked?null:10-count)&&s;
    },'Both paired clients must reconnect with the original entitlement');
    assert.equal(r.relayUrl,LOOPBACK);
    await until(()=>c.s.evaluate(`(() => {
      const roster=document.getElementById('pairRoster'),peer=document.getElementById('pairPeerStatus');
      return !!roster&&!roster.hidden&&!!peer&&peer.textContent.includes('在线');
    })()`),'Visible pairing roster did not restore');
  }
}
async function makePair(a,b){
  for(const c of [a,b])assert.equal((await getRelay(c)).paired,false,'Seed profiles must start unpaired');
  await a.s.evaluate("document.getElementById('createInvite').click()");
  const invite=await until(()=>a.s.evaluate("document.getElementById('inviteOut').value.includes('http://127.0.0.1:8791')&&document.getElementById('inviteOut').value"),'Real old-client invite missing');
  await b.s.evaluate(`(() => {
    document.getElementById('chooseJoin').click();
    const input=document.getElementById('inviteIn');
    input.value=${JSON.stringify(invite)};
    input.dispatchEvent(new Event('input',{bubbles:true}));
    document.getElementById('joinInvite').click();
  })()`);
  await ready(a,b,0,false);
}
async function sendSignal(from,to,used,unlocked){
  // Test actual interaction rather than just comparing serialized state.
  await to.p.evaluate("__pet.brain.tonightAwake=true; __pet.brain.setState('sit',120)");
  await from.s.evaluate(`(() => {
    if(document.getElementById('pairManagement')) { document.getElementById('moreSettings').open=true; document.getElementById('pairManagement').open=true; }
    const more=document.getElementById('signalPanel');
    if(more?.tagName==='DETAILS')more.open=true;
  })()`);
  const button=`document.querySelector('[data-signal-choice="miss-you"]')`;
  await until(()=>from.s.evaluate(`Boolean(${button} && !${button}.disabled)`),'Actual signal button unavailable');
  await from.s.evaluate(`${button}.click()`);
  const frame=await until(()=>to.p.evaluate(`(() => {
    const cat=__pet.cat;
    const name=Object.entries(cat.debug.tex).find(([,v])=>v===cat.quad.material.map)?.[0];
    return document.visibilityState==='visible'&&__pet.brain.state==='cuddle'&&/^cuddle_[12]$/.test(name||'')&&name;
  })()`),'Peer did not display the actual cuddle animation',12000);
  await ready(from,to,used,unlocked);
  return frame;
}
async function unlock(a,b){
  await a.s.evaluate(`(() => {
    document.getElementById('licenseCode').value=${JSON.stringify(process.env.ARIA_QA_TRIAL_CODE)};
    document.getElementById('redeemCode').click();
  })()`);
  await ready(a,b,1,true);
}
async function runPair(c,action){
  let a,b,success=false;
  try{
    a=await launch(c.profiles[0],portList[0]);
    b=await launch(c.profiles[1],portList[1]);
    const result=await action(a,b);
    success=true;
    return result;
  }finally{
    const cleaned=await Promise.allSettled([a,b].filter(Boolean).map(p=>stop(p,success)));
    if(success)for(const result of cleaned)if(result.status==='rejected')throw result.reason;
  }
}

try{
  if(phase==='seed'){
    assert.ok(['0.4.0','0.4.1'].includes(version),'Unexpected upgrade baseline');
    assert.ok(!existsSync(fixture),'Old-build fixtures already exist');
    for(const profile of [...defaults,...cases.flatMap(c=>c.profiles.filter(Boolean))]){
      assert.ok(!names.some(n=>existsSync(join(profile,n))),'Refusing a previously paired profile');
    }
    const saved=[];
    for(const c of cases){
      const frame=await runPair(c,async(a,b)=>{
        await makePair(a,b);
        const rendered=await sendSignal(a,b,1,false);
        if(c.unlock)await unlock(a,b);
        return rendered;
      });
      const actual=c.profiles.map(p=>p||defaultProfile());
      saved.push({name:c.name,fromVersion:version,used:1,unlocked:c.unlock,
        profiles:actual.map(p=>({path:p,hashes:snapshotFiles(p)})),rendered:frame});
      console.log('Seeded genuine '+version+' pair:',c.name);
    }
    const identities=saved.flatMap(c=>c.profiles.map(p=>p.hashes['installation-id']));
    assert.equal(new Set(identities).size,4,'The four synthetic devices must be independent');
    writeFileSync(fixture,JSON.stringify(saved));
  }else{
    const saved=JSON.parse(readFileSync(fixture,'utf8'));
    assert.ok(saved.every(c=>c.fromVersion!==version),'Must test a different installed version');
    assert.equal(saved.length,cases.length);
    // Test the effect of the installer before starting the new application.
    for(const c of saved)for(const p of c.profiles)
      assert.deepEqual(snapshotFiles(p.path),p.hashes,'Installer changed or removed persisted pair data');
    const checks=[];
    for(const c of cases){
      const old=saved.find(p=>p.name===c.name);
      const rendered=await runPair(c,async(a,b)=>{
        // No create/join actions in this phase. Both devices must simply reconnect.
        await ready(a,b,old.used,old.unlocked);
        assert.equal(await a.s.evaluate("document.getElementById('pairActions').hidden"),true);
        assert.equal(await b.s.evaluate("document.getElementById('pairActions').hidden"),true);
        const afterUsed=old.unlocked?old.used:old.used+1;
        return sendSignal(b,a,afterUsed,old.unlocked);
      });
      const actual=c.profiles.map(p=>p||defaultProfile());
      assert.deepEqual(actual,old.profiles.map(p=>p.path),'User-data path changed after upgrade');
      for(const p of old.profiles)
        assert.deepEqual(snapshotFiles(p.path),p.hashes,'Paired credential or stable ID changed after new app launch');
      checks.push({pair:c.name,fromVersion:old.fromVersion,toVersion:version,
        usedBefore:old.used,remainingBefore:old.unlocked?null:10-old.used,unlocked:old.unlocked,
        usedAfter:old.unlocked?old.used:old.used+1,remainingAfter:old.unlocked?null:9-old.used,
        bothOnlineWithoutRepair:true,defaultProfilePreserved:c.profiles[0]===null,
        installerRetainedCredentials:true,relaunchRetainedCredentials:true,rendered});
      console.log('Upgrade retention and actual interaction passed:',c.name);
    }
    // Only anonymous assertions, never IDs, tokens, encrypted files or hashes.
    writeFileSync('aria-upgrade-e2e-results.json',JSON.stringify({
      fromSource:'v'+saved[0].fromVersion+' at '+({'0.4.0':'23c6fb6048c620a674b50bf0b346ca472cad70aa','0.4.1':'224c7ac498639a603ef7ce51552a32041f04fe81'}[saved[0].fromVersion]),
      actualWindowsNsisInPlaceUpgrade:true,isolatedLoopbackWorker:true,checks
    },null,2));
  }
}finally{await Promise.allSettled([...active].map(c=>stop(c,false)));}
