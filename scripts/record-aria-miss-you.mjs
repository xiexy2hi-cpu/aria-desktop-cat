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
import {mkdirSync} from 'node:fs';
const dest='stills';mkdirSync(dest,{recursive:true});
const save=async (p,path,clip)=>{
  const r=await p.call('Page.captureScreenshot',{format:'png',...(clip?{clip}:{})});
  writeFileSync(dest+'/'+path+'.png',Buffer.from(r.data,'base64'));
};
const join=(p,s)=>p.eval(`document.getElementById('chooseJoin').click();document.getElementById('inviteIn').value=${JSON.stringify(s)};document.getElementById('joinInvite').click();`);
const mouse=async(p,type,x,y)=>p.call('Input.dispatchMouseEvent',{type,button:type==='mouseMoved'?'none':'left',buttons:type==='mousePressed'?1:0,x,y,clickCount:type==='mouseMoved'?0:1});
const isPaired=p=>p.eval("state.relay?.pairState==='paired' && state.relay?.peerOnline");
try{
  const [a,b,pa,pb]=await Promise.all([connect(9251,'settings'),connect(9252,'settings'),connect(9251,'index'),connect(9252,'index')]);
  await Promise.all([a,b].map(p=>until(()=>p.eval("Boolean(state?.version)"),'settings loaded')));
  if(!await isPaired(a)){
    await click(a,'chooseInvite'); await until(()=>a.eval("!document.getElementById('createInvite')?.disabled"),'invite control ready'); await click(a,'createInvite');
    const inv=await until(()=>value(a,'inviteOut'),'valid invite');
    await join(b,inv);
  }
  await until(async()=>await isPaired(a)&&await isPaired(b),'Both paired and online',17000);
  await Promise.all([pa,pb].map(p=>until(()=>p.eval("Boolean(window.__pet?.cat.ready && !window.__pet?.cat.loadError)"),'Cat sprites loaded')));
  await Promise.all([pa,pb].map((p,k)=>p.eval(`(() => {
    Object.assign(document.body.style,{background:${JSON.stringify(k===0?'linear-gradient(145deg,#F9E4C7,#E8B9AB)':'linear-gradient(145deg,#DCEBE4,#A5C8C3)')}});
    __pet.brain.tonightAwake=true; __pet.brain.x=-.12;__pet.brain.y=0;__pet.brain.setState('sit',120);
    document.getElementById('touch-result').hidden=true;document.getElementById('touch-signal').hidden=true;
  })()`)));
  await a.eval(`(()=> {const e=document.querySelector('button[data-signal-choice="miss-you"]');e.scrollIntoView({block:'center'});})()`);
  const p=await a.eval(`(() => {const e=document.querySelector('button[data-signal-choice="miss-you"]'); const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),w:innerWidth,h:innerHeight,heading:e.parentElement.parentElement.previousElementSibling?.textContent};})()`);
  const q=await pa.eval("({w:innerWidth,h:innerHeight})");
  console.log(JSON.stringify({p,q}));
  const desktop={x:Math.max(0,Math.round((q.w-520)/2)),y:Math.max(0,q.h-250),width:Math.min(520,q.w),height:Math.min(q.h,250),scale:1};
  const sc={x:Math.max(0,p.x-110),y:Math.max(0,p.y-85),width:Math.min(555,p.w-Math.max(0,p.x-110)),height:Math.min(182,p.h-Math.max(0,p.y-85)),scale:1};
  await sleep(240);
  await Promise.all([save(pa,'A_idle',desktop),save(pb,'B_idle',desktop),save(a,'settings',sc)]);
  const offsets=[];
  const t0=Date.now();
  await mouse(a,'mouseMoved',p.x,p.y);
  await mouse(a,'mousePressed',p.x,p.y);
  await mouse(a,'mouseReleased',p.x,p.y);
  const begin=Date.now();
  let confirmed=false,sprite=false, both=false;
  const mark=async()=>{try{
    const [sender,receiver]=await Promise.all([
      pa.eval("document.getElementById('touch-result')?.textContent"),
      pb.eval("({anim:__pet.brain.state,signal:__pet.brain.cuddleSignal, label:document.getElementById('touch-signal')?.textContent})")
    ]);
    sprite||=receiver.anim==='cuddle'&&receiver.signal==='miss-you'&&receiver.label.includes('想你');
    confirmed||=sender.includes('TA 已收到');
    both||=confirmed&&sprite;
    return {sender,receiver};
  }catch{return {}}};
  for(let i=0;i<39;i++){
    const t=Date.now()-begin;
    const names=[`A_${i}`,`B_${i}`];
    await Promise.all([save(pa,names[0],desktop),save(pb,names[1],desktop)]);
    offsets.push({t,names});
    if(i<6||i%3===0) await mark();
    if(Date.now()-begin>4300)break;
    await sleep(70);
  }
  const status=await text(a,'signalStatus');
  assert.ok(confirmed && sprite && both && status.includes('TA 已收到'),JSON.stringify({confirmed,sprite,both,status}));
  writeFileSync(dest+'/meta.json',JSON.stringify({offsets,p,settingsClip:sc,confirmed,sprite,both,status,clickCostMs:begin-t0}));
  console.log('Actual user-interface send, peer render, and confirmed receipt recorded',offsets.length);
} finally{for(const s of conns)s.close();}
