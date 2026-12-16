import {strict as assert} from 'node:assert';
import {setTimeout as sleep} from 'node:timers/promises';
import {writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';

const conns=[];
async function until(fn,label,ms=12000){
  const end=Date.now()+ms;
  let last;
  while(Date.now()<end){
    try{const v=await fn();if(v)return v;}catch(e){last=e.message;}
    await sleep(70);
  }
  throw Error(label+(last?' | '+last:''));
}
async function connect(port, page){
  const t=await until(async()=>{
    const list=await (await fetch('http://127.0.0.1:'+port+'/json',{signal:AbortSignal.timeout(1800)})).json();
    return list.find(x=>x.type==='page'&&x.url.endsWith('/renderer/'+page+'.html'));
  },'Missing client page '+port+' '+page,30000);
  const ws=new WebSocket(t.webSocketDebuggerUrl);
  conns.push(ws);
  await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true});});
  let id=0;
  const pending=new Map();
  ws.addEventListener('message',e=>{
    const packet=JSON.parse(e.data);
    const p=pending.get(packet.id);
    if(!p)return;
    clearTimeout(p.timer);pending.delete(packet.id);
    if(packet.error)p.reject(Error(packet.error.message));else p.resolve(packet.result);
  });
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    const req=++id;
    const timer=setTimeout(()=>{pending.delete(req);reject(Error(method+' timed out'))},2400);
    pending.set(req,{timer,resolve,reject});
    ws.send(JSON.stringify({id:req,method,params}));
  });
  const evalJs=async expression=>{
    const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);
    return r.result.value;
  };
  return {eval:evalJs,call};
}
const value=(c,id)=>c.eval(`document.getElementById(${JSON.stringify(id)})?.value`);
const text=(c,id)=>c.eval(`document.getElementById(${JSON.stringify(id)})?.textContent`);
const click=(c,id)=>c.eval(`document.getElementById(${JSON.stringify(id)}).click()`);
const waitText=(c,id,expected)=>until(async ()=>(await text(c,id))?.includes(expected),id+' missing '+expected);
const receive = p=>p.eval(`(() => {
  const c=__pet.cat;const frame=Object.entries(c.debug.tex).find(([,v])=>v===c.quad.material.map)?.[0];
  return __pet.brain.state==='cuddle' && /^cuddle_[12]$/.test(frame||'') ? frame : '';
})()`);
const usage=(c,count)=>until(()=>c.eval(`state.relay?.trialUsed===${count}`),'Expected usage '+count);
const showJoin=(c,invite)=>c.eval(`
  document.getElementById('chooseJoin').click();
  document.getElementById('inviteIn').value=${JSON.stringify(invite)};
  document.getElementById('joinInvite').click();
`);
async function pat(p) {
  const {x,y}=await p.eval(`(() => {
    const {brain,cat,camera}=__pet;
    brain.tonightAwake=true;brain.x=0;brain.y=0;brain.setState('sit',120);
    const v=cat.root.position.clone().set(0,.62,0).project(camera);
    return {x:Math.round((v.x*.5+.5)*innerWidth),y:Math.round((.5-v.y*.5)*innerHeight)};
  })()`);
  await sleep(70);
  const mouse=(type,button,buttons)=>p.call('Input.dispatchMouseEvent',{type,button,buttons,x,y,clickCount:type==='mouseMoved'?0:1});
  await mouse('mouseMoved','none',0);
  await mouse('mousePressed','left',1);
  await mouse('mouseReleased','left',0);
}
async function dockLeft(pa) {
  const points=await pa.eval(`(() => {
    const {brain,cat,camera}=__pet;
    brain.x=0;brain.y=0;brain.setState('sit',120);
    const v=cat.root.position.clone().set(0,.62,0).project(camera);
    return {fromX:Math.round((v.x*.5+.5)*innerWidth),fromY:Math.round((.5-v.y*.5)*innerHeight),left:12,toY:Math.round(innerHeight*.55)};
  })()`);
  await sleep(70);
  const sendMouse=(type,x,y,held)=>pa.call('Input.dispatchMouseEvent',{type,x,y,buttons:held?1:0,button:type==='mouseMoved'?'none':'left',clickCount:type==='mouseMoved'?0:1});
  await sendMouse('mouseMoved',points.fromX,points.fromY,false);
  await sendMouse('mousePressed',points.fromX,points.fromY,true);
  await sendMouse('mouseMoved',points.left,points.toY,true);
  await sendMouse('mouseReleased',points.left,points.toY,false);
  await until(async()=>{
    const p=await pa.eval('window.pet.getPetSettings()');
    return p?.nest?.edge==='left' && await pa.eval("document.getElementById('desktop-nest')?.hidden === false");
  },'Mouse edge drop did not save and display nest');
}
async function clickPhone(p) {
  const {x,y}=await until(()=>p.eval(`(() => {
    const el=document.getElementById('pair-phone');
    if(!el || el.hidden || el.disabled) return false;
    const box=el.getBoundingClientRect();
    return {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2)};
  })()`),'Desktop phone not available');
  await p.call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,buttons:0});
  await p.call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,buttons:1,button:'left',clickCount:1});
  await p.call('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,buttons:0,button:'left',clickCount:1});
}
function isolatedWindowsClipboard() {
  const base64=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string](Get-Clipboard -Raw)))'],
    {encoding:'utf8',timeout:3000}).trim();
  return Buffer.from(base64,'base64').toString('utf8').replace(/\r\n/g,'\n');
}
if (process.argv.includes('--verify-nest-restart')) {
  try {
    const p=await connect(9251,'index');
    const v=await until(async()=>{
      const r=await p.eval(`(() => document.getElementById('desktop-nest')?.hidden === false)()`);
      if (!r) return false;
      return p.eval("window.pet.getPetSettings()");
    },'Nest not shown after restart');
    assert.equal(v.nest?.edge,'left');
    console.log('Saved left-edge nest restored by a new Aria process');
  } finally {for(const c of conns)c.close()}
  process.exit(0);
}
try {
  const [a,b,pa,pb]=await Promise.all([connect(9251,'settings'),connect(9252,'settings'),connect(9251,'index'),connect(9252,'index')]);
  await Promise.all([a,b].map(c=>until(()=>c.eval("Boolean(state?.version)"),'Settings booted')));
  await Promise.all([pa,pb].map(c=>until(()=>c.eval("Boolean(window.__pet?.cat.ready && !window.__pet?.cat.loadError)"),'Cat sprites loaded')));
  for(const c of [a,b]) assert.equal(await c.eval("state.relay.relayUrl"),'http://127.0.0.1:8791');
  await dockLeft(pa);
  await until(()=>pa.eval(`(() => {
    const a=document.getElementById('desktop-nest').getBoundingClientRect();
    const b=document.getElementById('pair-phone').getBoundingClientRect();
    return b.width > 0 && Math.abs(b.y+b.height/2-a.y-a.height/2)<55 && Math.abs(b.x-a.x)<260;
  })()`),'Telephone did not sit by the nest');
  await clickPhone(pa);
  await waitText(pa,'pair-phone-speech','配对码已复制好了，喵！');
  const old=await until(()=>value(a,'inviteOut'),'First invitation from desktop phone');
  if (isolatedWindowsClipboard() !== old) throw Error('Desktop phone did not copy the entire invitation');
  await clickPhone(pa);
  await waitText(pa,'pair-phone-speech','配对码已复制好了，喵！');
  if (isolatedWindowsClipboard() !== old || await value(a,'inviteOut') !== old) throw Error('Repeated click changed a valid invitation');
  await pa.call('Emulation.setDefaultBackgroundColorOverride',{color:{r:237,g:243,b:251,a:1}});
  const clip=await pa.eval(`(() => {
    const phone=document.getElementById('pair-phone').getBoundingClientRect();
    const bubble=document.getElementById('pair-phone-speech').getBoundingClientRect();
    const nest=document.getElementById('desktop-nest').getBoundingClientRect();
    const x=Math.max(0,Math.floor(Math.min(phone.left,bubble.left,nest.left)-10));
    const y=Math.max(0,Math.floor(Math.min(phone.top,bubble.top,nest.top)-14));
    return {x,y,width:Math.min(440,innerWidth-x),height:Math.min(innerHeight-y,Math.ceil(nest.bottom-y+25)),scale:1};
  })()`);
  const shot=await pa.call('Page.captureScreenshot',{format:'png',clip});
  writeFileSync('aria-phone-invite-ui.png',Buffer.from(shot.data,'base64'));
  await pa.eval("window.pet.setSetting('resetNest',true)");
  await until(()=>pa.eval("document.getElementById('desktop-nest').hidden"),'Nest did not reset after telephone test');
  await click(a,'chooseInvite');
  await until(()=>a.eval("!document.getElementById('createInvite').disabled"),'Refresh invitation available');
  await click(a,'createInvite');
  const invite=await until(async()=>{const v=await value(a,'inviteOut');return v&&v!==old?v:false;},'Refreshed invitation');
  await click(a,'copyInvite');await waitText(a,'inviteCopyStatus','已完整复制');
  await showJoin(b,old);await waitText(b,'cuddleStatus','邀请已过期或已使用');
  await showJoin(b,invite);
  const online=async c=>await c.eval("state.relay?.pairState==='paired' && state.relay?.peerOnline===true && document.getElementById('pairPeerStatus').textContent.includes('在线')");
  await until(async()=>(await online(a))&&(await online(b)),'Both real clients online');
  await Promise.all([usage(a,0),usage(b,0)]);
  await until(()=>pa.eval("document.getElementById('pair-phone').hidden"),'Phone remained visible after pairing');
  const trials=[];
  for(const [from,to,direction] of [[a,pb,'A → B'],[b,pa,'B → A']]){
    await click(from,'testCuddle');
    await waitText(from,'testCuddleStatus','测试成功，TA 已收到');
    const frame=await until(()=>receive(to),'Peer rendered free test '+direction);
    await Promise.all([usage(a,0),usage(b,0)]);
    trials.push({direction,frame,used:0});
  }
  await sleep(1100);
  await click(a,'testCuddle');await waitText(a,'testCuddleStatus','本机已用过免费测试');
  await pat(pa);await waitText(pa,'touch-result','TA 已收到');
  const normalFrame=await until(()=>receive(pb),'Peer rendered normal touch');
  await Promise.all([usage(a,1),usage(b,1)]);
  const signals=[];
  for(const [source,target,key,label,count] of [
    [a,pb,'miss-you','想你',2], [b,pa,'cheer','加油',3], [a,pb,'goodnight','晚安',4],
  ]){
    await sleep(1100);
    await source.eval(`document.querySelector('button[data-signal-choice="${key}"]').click()`);
    await waitText(source,'signalStatus','TA 已收到');
    const frame=await until(async()=>{
      const v=await target.eval(`(() => {
        const p=__pet, c=p.cat;
        return {state:p.brain.state,signal:p.brain.cuddleSignal,label:document.getElementById('touch-signal')?.textContent,
          sprite:Object.entries(c.debug.tex).find(([,v])=>v===c.quad.material.map)?.[0]};
      })()`);
      return v.state==='cuddle' && v.signal===key && v.label?.includes(label) && v.sprite;
    },'Peer did not render signal '+key);
    await Promise.all([usage(a,count),usage(b,count)]);
    signals.push({key,frame,used:count});
  }
  await pb.eval('window.pet.quit(); true').catch(()=>{});
  await until(()=>a.eval("state.relay.status==='connected' && !state.relay.peerOnline"),'A detects B closed');
  await sleep(1100);
  await pat(pa);await waitText(pa,'touch-result','TA 不在线，未扣次数');await usage(a,4);
  await dockLeft(pa);
  await usage(a,4); // dragging doesn't send to the other device
  const result={relay:'real Worker in local Wrangler on 127.0.0.1; two installed Windows clients',desktopPhoneFullClipboardCopy:true,repeatedTapReusedSameInvite:true,inviteReissueAndCopy:true,expiredInviteRejected:true,bothOnline:true,trials,repeatedTestRejected:true,normal:{frame:normalFrame,used:1},signals,leftNestSaved:true,offline:{used:4,feedback:'TA 不在线，未扣次数'},productionChanged:false};
  writeFileSync('aria-pair-e2e-results.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
}finally{for(const c of conns)c.close()}
