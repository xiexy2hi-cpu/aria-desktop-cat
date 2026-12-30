import {strict as assert} from 'node:assert';
import {setTimeout as sleep} from 'node:timers/promises';
import {writeFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {verifyCompactSettings} from './test-rc6-settings.mjs';
import {verifyPackagedFeedback} from './test-packaged-feedback.mjs';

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
    const timer=setTimeout(()=>{pending.delete(req);reject(Error(method+' timed out'))},method==='Page.captureScreenshot'?12000:2400);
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
async function clickPairControl(c, part) {
  const sel=JSON.stringify('#desktop-pair-controls [data-part="'+part+'"]');
  const label=part==='invite'||part==='open';
  if(label) await startPhoneTrace(c);
  let point;
  const probeAt=()=>c.eval(`(() => {
    const el=document.querySelector(${sel}), hit=document.elementFromPoint(${point.x},${point.y});
    return {hittable:!!el&&!el.hidden&&!el.disabled&&!!el.getClientRects().length&&el.contains(hit),
      actualTarget:hit?.id||hit?.dataset?.part||hit?.tagName,interactive:__pet.interactive,
      menuHidden:document.getElementById('desktop-pair-menu').hidden};
  })()`);
  try {
    point=await until(()=>c.eval(`(() => {
      const el=document.querySelector(${sel});
      if (!el || el.hidden || el.disabled || !el.getClientRects().length) return false;
      const r=el.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
    })()`),'Desktop pair control not available: '+part);
    const {x,y}=point;
    if(label) {
      const before=await probeAt();
      assert.ok(before.hittable,'Label not hit-testable before move: '+JSON.stringify(before));
    }
    await c.call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,buttons:0});
    if(label) {
      const moved=await probeAt();
      assert.ok(moved.hittable&&moved.interactive,'Label lost native hit after moving from phone: '+JSON.stringify(moved));
    }
    await c.call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,buttons:1,button:'left',clickCount:1});
    try {
      if(label) {
        const pressed=await probeAt();
        assert.ok(pressed.hittable,'Label disappeared on pointerdown: '+JSON.stringify(pressed));
      }
    } finally {
      await c.call('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,buttons:0,button:'left',clickCount:1});
    }
    if(label) {
      await until(async()=>{
        const state=await phoneProbe(c);
        return state.menuHidden && state.events.some(e=>e.type==='click'&&e.target===part);
      },'Actual label click did not close the menu: '+part,2500);
      if(part==='open') await until(()=>c.eval("!document.querySelector('#desktop-pair-controls form').hidden"),'Actual receive label did not open paste form',2500);
    }
  } catch(error) {
    if(!label) throw error;
    throw Error(error.message+' | target '+JSON.stringify(point)+' | '+JSON.stringify(await phoneProbe(c)));
  }
}
async function pasteAndJoinDesktop(c, invite) {
  await c.eval(`(() => {
    const e=document.getElementById('desktop-pair-text');
    e.focus();e.select();
  })()`);
  await c.call('Input.insertText',{text:invite});
  assert.equal(await value(c,'desktop-pair-text'),invite);
  await clickPairControl(c,'submit');
}
async function catPoint(p) {
  return p.eval(`(() => {
    const {brain,cat,camera}=__pet;
    brain.tonightAwake=true;brain.x=0;brain.y=0;brain.setState('sit',120);
    const v=cat.root.position.clone().set(0,.62,0).project(camera);
    return {x:Math.round((v.x*.5+.5)*innerWidth),y:Math.round((.5-v.y*.5)*innerHeight)};
  })()`);
}
async function tapCat(p, stationaryHover = false, double = true) {
  const {x,y}=await catPoint(p);
  await sleep(70);
  const mouse=(type,button,buttons,clickCount=1)=>p.call('Input.dispatchMouseEvent',{type,button,buttons,x,y,clickCount:type==='mouseMoved'?0:clickCount});
  await mouse('mouseMoved','none',0);
  if (stationaryHover) {
    await until(()=>p.eval('__pet.interactive'),'Paired cat did not receive hover');
    await sleep(4600);
    assert.equal(await p.eval('__pet.interactive'),true,'Paired cat lost stationary hover interactivity');
  }
  await mouse('mousePressed','left',1);
  await mouse('mouseReleased','left',0);
  if (double) {
    await sleep(85);
    await mouse('mousePressed','left',1,2);
    await mouse('mouseReleased','left',0,2);
  }
}
async function localStroke(p, thenDrag = false) {
  const {x,y}=await catPoint(p);
  await sleep(70);
  await p.eval(`(() => {
    window.__strokeQA?.controller.abort();
    const controller=new AbortController();
    const watch=window.__strokeQA={controller,events:[]};
    for(const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture','gotpointercapture','blur']) {
      window.addEventListener(type,e=>{
        if(watch.events.length<60)watch.events.push({type,x:e.clientX,y:e.clientY,buttons:e.buttons,time:e.timeStamp,target:e.target?.id||e.target?.tagName,state:__pet.brain.state,dragging:__pet.brain.dragging,interactive:__pet.interactive});
      },{signal:controller.signal});
    }
  })()`);
  const mouse=(type,dx,dy,held)=>p.call('Input.dispatchMouseEvent',{
    type,x:x+dx,y:y+dy,buttons:held?1:0,button:type==='mouseMoved'?'none':'left',clickCount:type==='mouseMoved'?0:1,
  });
  try {
    await mouse('mouseMoved',0,0,false);
    await until(()=>p.eval('__pet.interactive'),'Local stroke starting point not interactive',2000);
    await mouse('mousePressed',0,0,true);
    // Distinguish a deliberate reversal from a CDP-coalesced tiny movement.
    await mouse('mouseMoved',12,0,true);
    await until(()=>p.eval(`__strokeQA.events.some(e=>e.type==='pointermove'&&e.buttons===1&&Math.abs(e.x-${x+12})<1)`),'First held stroke movement was not received',1000);
    await mouse('mouseMoved',6,0,true);
    await until(()=>p.eval("['pet','chin','tail','belly','annoyed'].includes(__pet.brain.state)"),'Horizontal stroke did not trigger local animation',2000);
    if (thenDrag) {
      await mouse('mouseMoved',55,-30,true);
      await until(()=>p.eval('__pet.brain.dragging'),'Stroke did not transition to drag',2000);
    }
  } catch (err) {
    throw Error(err.message+' | stroke trace '+JSON.stringify(await p.eval('({state:__pet.brain.state,x:__pet.brain.x,y:__pet.brain.y,events:__strokeQA.events})')));
  } finally {
    await mouse('mouseReleased',thenDrag?55:6,thenDrag?-30:0,false);
    await p.eval('__strokeQA?.controller.abort()').catch(()=>{});
  }
}
async function sendFromCatMenu(p, key) {
  const cat = await catPoint(p);
  await sleep(70);
  const input = (type, point, button, buttons) => p.call('Input.dispatchMouseEvent',{
    type,...point,button,buttons,clickCount:type==='mouseMoved'?0:1,
  });
  await input('mouseMoved',cat,'none',0);
  await input('mousePressed',cat,'right',2);
  await input('mouseReleased',cat,'right',0);
  const button=await until(()=>p.eval(`(() => {
    const menu=document.getElementById('cat-signal-menu');
    const btn=menu?.querySelector('[data-signal-choice="'+${JSON.stringify(key)}+'"]');
    if (!btn || menu.hidden) return null;
    const r=btn.getBoundingClientRect();
    return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
  })()`),'Right-click did not show desktop signal '+key);
  await input('mouseMoved',button,'none',0);
  await input('mousePressed',button,'left',1);
  await input('mouseReleased',button,'left',0);
}
async function dockLeft(pa) {
  const points=await pa.eval(`(() => {
    const {brain,cat,camera}=__pet;
    brain.tonightAwake=true;brain.setState('sit',120);
    const v=cat.root.getWorldPosition(cat.root.position.clone());
    v.y+=.62;v.project(camera);
    return {fromX:Math.round((v.x*.5+.5)*innerWidth),fromY:Math.round((.5-v.y*.5)*innerHeight),left:12,toY:Math.round(innerHeight*.55)};
  })()`);
  await sleep(70);
  const sendMouse=(type,x,y,held)=>pa.call('Input.dispatchMouseEvent',{type,x,y,buttons:held?1:0,button:type==='mouseMoved'?'none':'left',clickCount:type==='mouseMoved'?0:1});
  await pa.eval(`(() => {
    window.__dockQa?.abort();
    const controller = window.__dockQa = new AbortController();
    window.__dockEvents = [];
    for (const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture','blur','resize','visibilitychange']) {
      window.addEventListener(type,event => {
        if (window.__dockEvents.length < 40) window.__dockEvents.push({
          type,x:event.clientX,y:event.clientY,buttons:event.buttons,
          state:__pet.brain.state,visible:document.visibilityState,focused:document.hasFocus(),
        });
      }, {capture:true,signal:controller.signal});
    }
  })()`);
  const probe = () => pa.eval(`({
    visible:!document.querySelector('#desktop-nest-preview')?.hidden,
    drag:__pet.brain.state==='drag' && __pet.brain.dragging,
    x:__pet.brain.x,
    events:window.__dockEvents,
  })`);
  const check = async (predicate, label) => {
    try { return await until(async () => predicate(await probe()),label,3500); }
    catch(error) { throw Error(error.message+' | '+JSON.stringify(await probe())); }
  };
  try {
    await sendMouse('mouseMoved',points.fromX,points.fromY,false);
    await sendMouse('mousePressed',points.fromX,points.fromY,true);
    const savedBefore = (await pa.eval('window.pet.getPetSettings()')).nest;
    // A press alone is now a candidate tap; a vertical movement explicitly lifts the cat.
    await sendMouse('mouseMoved',points.fromX,points.fromY-18,true);
    await check(s=>s.drag,'Held vertical movement did not lift cat');
    await sendMouse('mouseMoved',points.left,points.toY,true);
    await check(s=>s.drag && s.visible,'Dragging to edge did not show nest preview');
    assert.deepEqual((await pa.eval('window.pet.getPetSettings()')).nest,savedBefore,'Preview must not persist');
    await sendMouse('mouseMoved',await pa.eval("Math.round(innerWidth / 2)"),points.toY,true);
    await check(s=>s.drag && !s.visible && s.x>-1,'Moving away from edge did not clear preview during the held drag');
    // Return to a different point on the same edge; both placements must preview.
    await sendMouse('mouseMoved',points.left+6,points.toY-14,true);
    await check(s=>s.drag && s.visible,'Returning to edge did not restore preview');
    await sendMouse('mouseReleased',points.left+6,points.toY-14,false);
    await check(s=>!s.drag && !s.visible,'Dropping did not clear preview');
    await until(async()=>{
      const p=await pa.eval('window.pet.getPetSettings()');
      return p?.nest?.edge==='left' && await pa.eval("document.getElementById('desktop-nest')?.hidden === false");
    },'Mouse edge drop did not save and display nest');
  } finally {await pa.eval('window.__dockQa?.abort()');}
}
const nestVisual = p => p.eval(`(() => {
  const {brain,cat}=__pet;
  return {home:brain.nestHomeX,x:brain.x,state:brain.state,lift:cat.root.parent.position.y,
    empty:brain.nestHomeX===null,visible:!document.querySelector('#desktop-nest').hidden};
})()`);
async function moveNestOccupant(p, enter) {
  await until(()=>p.eval("!__pet.brain.dragging && __pet.brain.state !== 'fall' && Math.abs(__pet.brain.y)<.025"),
    enter?'Cat did not land outside before re-entry':'Cat did not settle in its bed before leaving');
  const pts=await p.eval(`(() => {
    const {brain,cat,camera}=__pet;
    brain.tonightAwake=true;brain.setState('sit',120);
    const v=cat.root.getWorldPosition(cat.root.position.clone());v.y+=.62;v.project(camera);
    const bed=document.querySelector('#desktop-nest').getBoundingClientRect();
    return {from:{x:Math.round((v.x*.5+.5)*innerWidth),y:Math.round((.5-v.y*.5)*innerHeight)},
      dest:${enter} ? {x:Math.round(bed.left+bed.width/2),y:Math.round(bed.top+bed.height/2)}
        : {x:Math.round(innerWidth*.56),y:Math.round(innerHeight*.46)}};
  })()`);
  const send=(type,point,held)=>p.call('Input.dispatchMouseEvent',{type,...point,buttons:held?1:0,
    button:type==='mouseMoved'?'none':'left',clickCount:type==='mouseMoved'?0:1});
  await sleep(85);
  await send('mouseMoved',pts.from,false);
  await send('mousePressed',pts.from,true);
  try {
    try {
      await send('mouseMoved',{x:pts.from.x,y:pts.from.y-18},true);
      await until(()=>p.eval('__pet.brain.dragging'),enter?'Could not lift free cat for re-entry':'Could not lift cat out of its bed',3000);
    } catch (error) {
      throw Error(error.message+' | '+JSON.stringify({pts,cat:await nestVisual(p)}));
    }
    await send('mouseMoved',pts.dest,true);
  } finally { await send('mouseReleased',pts.dest,false); }
  await until(async()=>{
    const [info,settings]=await Promise.all([nestVisual(p),p.eval('window.pet.getPetSettings()')]);
    return info.visible && info.empty===!enter && settings.nest?.edge==='left' &&
      settings.nestOccupied===enter && (enter ? info.lift>0 : info.lift===0);
  },enter?'Could not drag Aria back into its bed':'Empty bed did not stay put after leaving');
}
async function verifyRestingInNest(p) {
  await until(async()=> (await nestVisual(p)).state!=='fall','Aria did not settle into its bed');
  for(const type of ['walk','run','pounce']){
    await p.eval(`__pet.brain.setState(${JSON.stringify(type)}, 3)`);
    const v=await nestVisual(p);
    assert.equal(v.state,'sit','Nest must not accept travel animation '+type);
    assert.ok(Number.isFinite(v.home) && Math.abs(v.x-v.home)<.02,'Nest cat drifted off center');
  }
}
// A real top-level blur/leave intentionally dismisses the popover. Keep a
// short renderer event trace to distinguish that from a missed/toggled click.
async function startPhoneTrace(p) {
  await p.eval(`(() => {
    window.__phoneQa?.stop();
    const controller=new AbortController(), entries=[];
    const phone=document.getElementById('pair-phone'), menu=document.getElementById('desktop-pair-menu');
    const push=(type,e)=> {
      entries.push({type,target:e?.target?.id || e?.target?.dataset?.part || e?.target?.tagName,
        x:e?.clientX,y:e?.clientY,buttons:e?.buttons,time:Math.round(performance.now()),
        expanded:phone.getAttribute('aria-expanded'),menuHidden:menu.hidden,focused:document.hasFocus(),
        visible:document.visibilityState,interactive:__pet.interactive});
      if(entries.length>60) entries.shift();
    };
    for(const type of ['pointermove','pointerdown','pointerup','click','pointerleave','pointercancel','focus','blur','visibilitychange','resize']){
      window.addEventListener(type,e=>push(type,e),{capture:true,signal:controller.signal});
    }
    const observer=new MutationObserver(()=>push('menu-state'));
    observer.observe(phone,{attributes:true,attributeFilter:['aria-expanded']});
    observer.observe(menu,{attributes:true,attributeFilter:['hidden']});
    window.__phoneQa={entries,stop(){controller.abort();observer.disconnect();}};
  })()`);
}
async function phoneProbe(p) {
  return p.eval(`(() => {
    const phone=document.getElementById('pair-phone'),menu=document.getElementById('desktop-pair-menu');
    const buttons=[...menu.querySelectorAll('button')];
    const rect=e=>e.getBoundingClientRect().toJSON();
    const box=rect(phone),hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2);
    return {expanded:phone.getAttribute('aria-expanded'),phoneHidden:phone.hidden,
      menuHidden:menu.hidden,labels:buttons.map(b=>({hidden:b.hidden,rect:rect(b)})),
      phoneRect:box,menuRect:rect(menu),hit:hit?.id||hit?.tagName,focused:document.hasFocus(),
      speech:document.getElementById('pair-phone-speech').textContent,phoneDisabled:phone.disabled,
      formHidden:document.querySelector('#desktop-pair-controls form').hidden,
      visible:document.visibilityState,interactive:__pet.interactive,
      events:window.__phoneQa?.entries||[]};
  })()`);
}
async function waitPhoneCopy(c) {
  try { await waitText(c,'pair-phone-speech','邀请复制好啦！整段发给 TA，我在这儿等。'); }
  catch(error) { throw Error(error.message+' | '+JSON.stringify(await phoneProbe(c))); }
}
async function clickPhone(p, expectedExpanded) {
  // The phone can relocate immediately after nest reset while the cat's
  // geometry settles. Aim at the rendered, stable target, not an old frame.
  // Never retry a click that failed to open the menu; retain the real trace.
  await startPhoneTrace(p);
  let point, gate;
  const probe=()=>p.eval(`(() => {
    const el=document.getElementById('pair-phone');
    if(!el || el.hidden || el.disabled) return false;
    const r=el.getBoundingClientRect();
    const x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);
    return {x,y,hit:el.contains(document.elementFromPoint(x,y)),expanded:el.getAttribute('aria-expanded')==='true'};
  })()`);
  const same=(a,b)=>a&&b&&a.hit&&b.hit&&a.x===b.x&&a.y===b.y&&a.expanded===b.expanded;
  try {
    point=await until(async()=>{
      const a=await probe();
      if (!a?.hit) return false;
      await sleep(90);
      const b=await probe();
      return same(a,b)&&b;
    },'Desktop phone did not settle at a hittable position',3000);
    const {x,y}=point;
    if(expectedExpanded!==undefined) assert.equal(point.expanded,expectedExpanded,'Unexpected pre-click phone state');
    await p.call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,buttons:0});
    gate=await until(async()=>{
      const now=await probe();
      if(!same(point,now)) throw Error('Phone moved after the pointer arrived');
      return await p.eval(`__pet.interactive && document.elementFromPoint(${x},${y})===document.getElementById('pair-phone')`);
    },'Actual phone hover did not become interactive',2000);
    await sleep(70); // allow the asynchronous Electron hit gate to reach the native window
    assert.ok(same(point,await probe()),'Phone moved before pointerdown');
    await p.call('Input.dispatchMouseEvent',{type:'mousePressed',x,y,buttons:1,button:'left',clickCount:1});
    await p.call('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,buttons:0,button:'left',clickCount:1});
    await until(()=>p.eval(`(() => {
      const phone=document.getElementById('pair-phone'),menu=document.getElementById('desktop-pair-menu');
      const expanded=${!point.expanded};
      return phone.getAttribute('aria-expanded')===String(expanded) && menu.hidden!==expanded &&
        window.__phoneQa.entries.some(e=>e.type==='click'&&e.target==='pair-phone');
    })()`),'One real phone click did not toggle both labels',2500);
  } catch(error) {
    throw Error(error.message+' | phone target '+JSON.stringify(point)+' | input gate '+JSON.stringify(gate)+' | '+JSON.stringify(await phoneProbe(p)));
  }
}
// Cold-start phone is icon-only. The two labels only appear together after
// a real click, with equal measured dimensions and no obstructed hit areas.
async function assertPhoneAccessible(p, nestExpected, label, expanded=false) {
  try {
    await until(()=>p.eval(`(() => {
    const phone=document.getElementById('pair-phone');
    const menu=document.getElementById('desktop-pair-menu');
    const invite=document.querySelector('#desktop-pair-controls [data-part="invite"]');
    const join=document.querySelector('#desktop-pair-controls [data-part="open"]');
    const bed=document.getElementById('desktop-nest'), expanded=${expanded};
    if (bed.hidden===${nestExpected} || phone.hidden || phone.disabled ||
      menu.hidden===expanded || invite.hidden===expanded || join.hidden===expanded ||
      phone.getAttribute('aria-expanded')!==String(expanded) || phone.textContent.trim()) return false;
    const rect=el=>el.getBoundingClientRect();
    const visible=el=>{
      const r=rect(el), css=getComputedStyle(el);
      return r.width>0 && r.height>0 && r.left>=0 && r.right<=innerWidth
        && r.top>=0 && r.bottom<=innerHeight && css.visibility==='visible'
        && el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    };
    if (!visible(phone)) return false;
    if(expanded){
      if(!visible(invite)||!visible(join)) return false;
      const a=rect(invite),b=rect(join);
      if(Math.abs(a.width-b.width)>.1 || Math.abs(a.height-b.height)>.1 ||
        invite.textContent.trim()!=='邀请 TA' || join.textContent.trim()!=='我有邀请') return false;
    } else if(invite.getClientRects().length || join.getClientRects().length) return false;
    const cat=__pet.cat,quad=cat.quad;
    const w=quad.geometry.parameters.width/2,h=quad.geometry.parameters.height/2;
    const pts=[];
    for(const x of [-w,w])for(const y of [-h,h]){
      const v=cat.root.position.clone().set(x,y,0).applyMatrix4(quad.matrixWorld).project(__pet.camera);
      pts.push({x:(v.x+1)*innerWidth/2,y:(1-v.y)*innerHeight/2});
    }
    const sprite={left:Math.min(...pts.map(v=>v.x)),right:Math.max(...pts.map(v=>v.x)),
      top:Math.min(...pts.map(v=>v.y)),bottom:Math.max(...pts.map(v=>v.y))};
    const overlaps=(a,b)=>a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top;
    const targets=[rect(phone),...(expanded?[rect(invite),rect(join)]:[])];
    const obstacles=[sprite,...(bed.hidden?[]:[rect(bed)])];
    return targets.every((a,i)=>obstacles.every(o=>!overlaps(a,o)) &&
      targets.slice(i+1).every(b=>!overlaps(a,b)));
  })()`),label);
  } catch(error) {
    throw Error(error.message+' | '+JSON.stringify(await phoneProbe(p)));
  }
}
async function captureBeforeNest(p, filename='aria-phone-before-nest.png') {
  const clip=await p.eval(`(() => {
    const cat=__pet.cat,quad=cat.quad,w=quad.geometry.parameters.width/2,h=quad.geometry.parameters.height/2;
    const pts=[];
    for(const x of [-w,w])for(const y of [-h,h]){
      const v=cat.root.position.clone().set(x,y,0).applyMatrix4(quad.matrixWorld).project(__pet.camera);
      pts.push({x:(v.x+1)*innerWidth/2,y:(1-v.y)*innerHeight/2});
    }
    const r=[...document.querySelectorAll('#pair-phone,#pair-phone-speech,#desktop-pair-menu')]
      .filter(el=>!el.hidden).map(el=>el.getBoundingClientRect());
    const left=Math.max(0,Math.floor(Math.min(...r.map(v=>v.left),...pts.map(v=>v.x))-16));
    const top=Math.max(0,Math.floor(Math.min(...r.map(v=>v.top),...pts.map(v=>v.y))-16));
    const right=Math.min(innerWidth,Math.ceil(Math.max(...r.map(v=>v.right),...pts.map(v=>v.x))+16));
    const bottom=Math.min(innerHeight,Math.ceil(Math.max(...r.map(v=>v.bottom),...pts.map(v=>v.y))+16));
    return {x:left,y:top,width:right-left,height:bottom-top,scale:1};
  })()`);
  const shot=await p.call('Page.captureScreenshot',{format:'png',clip});
  writeFileSync(filename,Buffer.from(shot.data,'base64'));
}
// Validate the *actual rendered* rectangles, not merely visible text.
async function assertBubbleAvoidance(p, ids) {
  await until(()=>p.eval(`(() => {
    const ids=${JSON.stringify(ids)};
    const rect=el=>el.getBoundingClientRect();
    const visible=el=>el && !el.hidden && el.offsetWidth && el.offsetHeight && getComputedStyle(el).visibility==='visible';
    const overlays=ids.map(id=>document.getElementById(id));
    if(!overlays.every(visible)) return false;
    const cat=__pet.cat, quad=cat.quad;
    const w=quad.geometry.parameters.width/2,h=quad.geometry.parameters.height/2;
    const points=[];
    for(const x of [-w,w])for(const y of [-h,h]){
      const v=cat.root.position.clone().set(x,y,0).applyMatrix4(quad.matrixWorld).project(__pet.camera);
      points.push({x:(v.x+1)*innerWidth/2,y:(1-v.y)*innerHeight/2});
    }
    const catBox={left:Math.min(...points.map(p=>p.x)),right:Math.max(...points.map(p=>p.x)),
      top:Math.min(...points.map(p=>p.y)),bottom:Math.max(...points.map(p=>p.y))};
    const blocks=[catBox,...[...document.querySelectorAll('#desktop-nest,#nest-front,#desktop-nest-preview,#pair-phone,#desktop-pair-controls > *,#cat-signal-menu')].filter(visible).map(rect)];
    const overlap=(a,b)=>a.left<b.right+2 && a.right>b.left-2 && a.top<b.bottom+2 && a.bottom>b.top-2;
    for(const el of overlays){
      const r=rect(el);
      if(r.left<0 || r.top<0 || r.right>innerWidth || r.bottom>innerHeight || blocks.some(b=>overlap(r,b))) return false;
      blocks.push(r);
    }
    return true;
  })()`),'Concurrent bubbles overlapped a cat, prop, another bubble, or interactive control');
}
function isolatedWindowsClipboard() {
  const base64=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string](Get-Clipboard -Raw)))'],
    {encoding:'utf8',timeout:15000}).trim();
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
    assert.equal(v.nestOccupied,false);
    await until(()=>p.eval("Boolean(window.__pet?.cat.ready)"),'Sprites did not load after restart');
    const empty=await nestVisual(p);
    assert.ok(empty.empty && empty.visible && empty.lift===0,'Restart unexpectedly put the cat back into the nest');
    await moveNestOccupant(p,true);
    await verifyRestingInNest(p);
    console.log('Left-edge bed stays empty after restart; the cat can re-enter and stays centered');
  } finally {for(const c of conns)c.close()}
  process.exit(0);
}
try {
  const [a,b,pa,pb]=await Promise.all([connect(9251,'settings'),connect(9252,'settings'),connect(9251,'index'),connect(9252,'index')]);
  await Promise.all([a,b].map(c=>until(()=>c.eval("Boolean(state?.version)"),'Settings booted')));
  await verifyCompactSettings(b, until);
  await until(()=>b.eval("!document.getElementById('publicFreeCode').hidden && document.getElementById('licenseCode').value==='' && !document.getElementById('licenseCode').hasAttribute('value') && !document.getElementById('copyFreeCode')"),'Trial code must be a blank manual entry');
  await click(b,'redeemCode');
  await waitText(b,'freeCodeFeedback','请输入试用码');
  await b.eval("document.getElementById('licenseCode').value='qa-not-a-code'");
  await click(b,'redeemCode');
  await waitText(b,'freeCodeFeedback','先和 TA 完成配对');
  await b.eval("document.getElementById('licenseCode').value=''; document.getElementById('freeCodeFeedback').textContent=''");


  await verifyPackagedFeedback(b, until);
  console.log('Packaged Settings feedback submit, receipt retry and authorized read passed');
  await Promise.all([pa,pb].map(c=>until(()=>c.eval("Boolean(window.__pet?.cat.ready && !window.__pet?.cat.loadError)"),'Cat sprites loaded')));
  for(const c of [a,b]) assert.equal(await c.eval("state.relay.relayUrl"),'http://127.0.0.1:8791');
  // Real invitation before ever creating a nest. Stop autonomous walking
  // without moving the sprite so evidence shows the actual initial location.
  await pa.eval("__pet.brain.tonightAwake=true; __pet.brain.setState('sit',120)");
  await assertPhoneAccessible(pa,false,'Fresh A did not expose the desktop phone without a nest');
  await assertPhoneAccessible(pb,false,'Fresh B did not expose the desktop invite controls without a nest');
  await pa.call('Emulation.setDefaultBackgroundColorOverride',{color:{r:249,g:242,b:236,a:1}});
  await captureBeforeNest(pa);
  const beforePhoneTap=await value(a,'inviteOut');
  await startPhoneTrace(pa);
  await clickPhone(pa,false);
  await assertPhoneAccessible(pa,false,'Phone did not reveal two equal-size labels',true);
  assert.equal(await value(a,'inviteOut'),beforePhoneTap,'Phone tap incorrectly generated an invitation');
  // Prove successive real taps with no screenshot/Emulation in between:
  // capture can move native focus and dismiss the menu independently.
  await clickPhone(pa,true);
  await assertPhoneAccessible(pa,false,'Second tap did not close labels');
  await sleep(180);
  await assertPhoneAccessible(pa,false,'Closed labels reopened without a new tap');
  console.log('Real phone toggle: closed -> open -> closed, stable for subsequent render frames');
  await clickPhone(pa,false);
  await assertPhoneAccessible(pa,false,'Phone labels did not reopen',true);
  await captureBeforeNest(pa,'aria-phone-menu.png');
  const afterCapture=await phoneProbe(pa);
  console.log('After phone screenshot: '+JSON.stringify({expanded:afterCapture.expanded,
    menuHidden:afterCapture.menuHidden,focused:afterCapture.focused,
    events:afterCapture.events.slice(-12)}));
  // A genuine outside move dismisses the menu; prove that separately, then
  // reopen before selecting a label with no screenshot/focus step in between.
  await pa.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:0,y:0,buttons:0});
  await assertPhoneAccessible(pa,false,'Outside movement did not close both labels');
  await clickPhone(pa,false);
  await assertPhoneAccessible(pa,false,'Both labels must be open before selecting Invite',true);
  await clickPairControl(pa,'invite');
  await waitPhoneCopy(pa);
  await assertPhoneAccessible(pa,false,'Invite action did not close both labels');
  const old=await until(()=>value(a,'inviteOut'),'First invitation before any nest');
  const firstExpiry=await a.eval('state.relay.inviteExpiresAt');
  async function assert72HourInvite() {
    const v=await a.eval(`(() => {
      const expiry=state.relay.inviteExpiresAt, date=new Date(expiry);
      const now=new Date(), prefix=date.getFullYear()===now.getFullYear()?'':date.getFullYear()+'年';
      const local=prefix+(date.getMonth()+1)+'月'+date.getDate()+'日 '+String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0');
      return {expiry, remaining:expiry-Date.now(), local, display:document.getElementById('cuddleStatus').textContent};
    })()`);
    assert.ok(v.remaining<=3*24*60*60*1000 && v.remaining>3*24*60*60*1000-60_000,'Real Worker did not issue a 72-hour invitation');
    assert.ok(v.display.includes(v.local+' 前有效'),'The installed settings UI did not display the actual expiration date and time: '+v.display);
    return v.expiry;
  }
  assert.equal(await assert72HourInvite(),firstExpiry);

  if (isolatedWindowsClipboard() !== old) throw Error('Cold-start phone did not copy the entire invitation');
  await assertBubbleAvoidance(pa,['pair-phone-speech']);
  await captureBeforeNest(pa,'aria-phone-copy.png');
  // Synthetic renderer-only status checks supplement the real sends below.
  // This verifies visible, readable, nonblocking feedback even for a legacy status.
  for(const [status,label] of [
    ['sending','小猫正在带话'], ['forwarded','暗号寄出啦，还没收到回音'],
    ['unconfirmed','还没确认送到'], ['peer-upgrade','TA 的小猫还没学会这个暗号'],
  ]){
    await pa.eval(`__pet.cmd({cmd:'cuddle-result',value:{status:${JSON.stringify(status)}}})`);
    await waitText(pa,'touch-result',label);
    await until(()=>pa.eval(`(() => {
      const q=document.querySelector('#touch-result'), r=q.getBoundingClientRect();
      const css=getComputedStyle(q);
      return !q.hidden && r.width>0 && r.height>0 && r.left>=0 && r.right<=innerWidth+1 &&
        r.top>=0 && r.bottom<=innerHeight+1 && q.scrollWidth<=q.clientWidth+1 &&
        css.pointerEvents==='none' && css.visibility==='visible';
    })()`),'The cat feedback bubble was clipped or blocked clicks');
  }
  await pa.eval("__pet.cmd({cmd:'cuddle-result',value:{status:'unknown-test-state'}})");
  await dockLeft(pa);
  await until(()=>pa.eval(`(() => {
    const a=document.getElementById('desktop-nest').getBoundingClientRect();
    const b=document.getElementById('pair-phone').getBoundingClientRect();
    return b.width > 0 && Math.abs(b.y+b.height/2-a.y-a.height/2)<55 && Math.abs(b.x-a.x)<260;
  })()`),'Telephone did not sit by the nest');
  await clickPhone(pa);
  await clickPairControl(pa,'invite');
  await waitPhoneCopy(pa);
  if (isolatedWindowsClipboard() !== old || await value(a,'inviteOut') !== old)
    throw Error('Docking changed the valid cold-start invitation');
  await clickPhone(pa);
  await clickPairControl(pa,'invite');
  await waitPhoneCopy(pa);
  if (isolatedWindowsClipboard() !== old || await value(a,'inviteOut') !== old) throw Error('Repeated click changed a valid invitation');
  // The phone invitation is a real action. A concurrent synthetic result
  // recreates the reported overlapping double-bubble case while docked.
  await pa.eval("__pet.cmd({cmd:'cuddle-result',value:{status:'peer-upgrade'}})");
  await assertBubbleAvoidance(pa,['pair-phone-speech','touch-result']);

  await pa.call('Emulation.setDefaultBackgroundColorOverride',{color:{r:237,g:243,b:251,a:1}});
  const clip=await pa.eval(`(() => {
    const phone=document.getElementById('pair-phone').getBoundingClientRect();
    const bubble=document.getElementById('pair-phone-speech').getBoundingClientRect();
    const result=document.getElementById('touch-result').getBoundingClientRect();
    const nest=document.getElementById('desktop-nest').getBoundingClientRect();
    const x=Math.max(0,Math.floor(Math.min(phone.left,bubble.left,nest.left,result.left)-10));
    const y=Math.max(0,Math.floor(Math.min(phone.top,bubble.top,nest.top,result.top)-14));
    return {x,y,width:Math.min(440,innerWidth-x),height:Math.min(innerHeight-y,Math.ceil(nest.bottom-y+25)),scale:1};
  })()`);
  const shot=await pa.call('Page.captureScreenshot',{format:'png',clip});
  writeFileSync('aria-phone-invite-ui.png',Buffer.from(shot.data,'base64'));
  await pa.eval("__pet.cmd({cmd:'cuddle-result',value:{status:'unknown-test-state'}})");
  await assertPhoneAccessible(pa,true,'Occupied nest phone was obstructed');
  await moveNestOccupant(pa,false);
  await assertPhoneAccessible(pa,true,'Phone disappeared or was obstructed when the cat left its bed');
  await a.eval("window.pet.setSetting('resetNest',true)");
  await until(()=>pa.eval("document.getElementById('desktop-nest').hidden"),'Nest did not reset after telephone test');
  await assertPhoneAccessible(pa,false,'Phone disappeared after resetting nest');
  await clickPhone(pa);
  await clickPairControl(pa,'invite');
  await waitPhoneCopy(pa);
  if (isolatedWindowsClipboard() !== old || await value(a,'inviteOut') !== old)
    throw Error('Resetting the nest changed the valid invitation');
  await click(a,'chooseInvite');
  await until(()=>a.eval("!document.getElementById('createInvite').disabled"),'Copy invitation available');
  await click(a,'createInvite');
  await waitText(a,'cuddleStatus','已复制');
  assert.equal(await value(a,'inviteOut'),old,'Settings copy invalidated the existing invite');
  assert.equal(await a.eval('state.relay.inviteExpiresAt'),firstExpiry,'Copy unexpectedly extended the existing invite');
  assert.equal(isolatedWindowsClipboard(),old);
  // A deliberate cancel in less-frequent management is the only way to
  // replace a still-valid invite; repeated copying never reissues it.
  await a.eval("document.getElementById('moreSettings').open=true;document.getElementById('pairManagement').open=true");
  await click(a,'unlinkCuddle');
  await click(a,'confirmUnlink');
  // clearCuddleCredential publishes an unpaired notification before its
  // IPC invocation resolves. Wait for the renderer's own busy/finally
  // transition as a real user would; a disabled DOM .click() is a no-op.
  const inviteUi = () => a.eval(`(() => {
    const button=document.getElementById('createInvite');
    const relay=state.relay || {};
    return {busy:pairingBusy,paired:relay.paired,pairState:relay.pairState,
      disabled:button.disabled,visible:!button.closest('[hidden]')&&button.getBoundingClientRect().height>0,
      panel:pairOption,hasInvite:!!relay.inviteText,hasInput:!!document.getElementById('inviteOut').value,
      status:document.getElementById('cuddleStatus').textContent};
  })()`);
  async function waitInviteUI(predicate,label) {
    let latest;
    try {return await until(async()=>{latest=await inviteUi();return predicate(latest)&&latest;},label);}
    catch(error){throw Error(error.message+' | '+JSON.stringify(latest));}
  }
  await waitInviteUI(s=>s.paired===false&&!s.busy&&!s.disabled&&s.visible&&!s.hasInvite&&!s.hasInput,
    'Cancel old invitation did not settle to enabled copy control');
  await a.eval("document.getElementById('pairManagement').open=false;document.getElementById('moreSettings').open=false");
  await waitInviteUI(s=>s.paired===false&&!s.busy&&!s.disabled&&s.visible,'New copy invitation control unavailable');
  await click(a,'createInvite');
  await waitInviteUI(s=>s.pairState==='pending'&&!s.busy&&s.hasInvite&&s.hasInput,'New invitation after deliberate cancel');
  const invite=await value(a,'inviteOut');
  assert.notEqual(invite,old,'Cancel and recreate must invalidate the old invitation');
  await waitText(a,'cuddleStatus','已复制');assert.equal(isolatedWindowsClipboard(),invite);
  assert.ok(await assert72HourInvite() > firstExpiry,'New invitation did not start a new expiry');
  await clickPhone(pb);
  await assertPhoneAccessible(pb,false,'Recipient phone labels did not expand',true);
  await clickPairControl(pb,'open');
  await until(() => pb.eval("!document.querySelector('#desktop-pair-controls form').hidden"),'Desktop paste form opened');
  await pasteAndJoinDesktop(pb,old);
  await waitText(pb,'desktop-pair-status','这份邀请过期或用过啦');
  await pasteAndJoinDesktop(pb,invite);
  await until(() => pb.eval("document.querySelector('#desktop-pair-controls form').hidden"),'Successful join closes the overlay');
  const online=async c=>await c.eval("state.relay?.pairState==='paired' && state.relay?.peerOnline===true && document.getElementById('pairPeerStatus').textContent.includes('在线')");
  await until(async()=>(await online(a))&&(await online(b)),'Both real clients online');
  await Promise.all([usage(a,0),usage(b,0)]);
  await until(()=>pa.eval("document.getElementById('pair-phone').hidden"),'Phone remained visible after pairing');
  // Genuine same-flow feedback: when B immediately tests, the paired
  // invitation and the free trial receipt become one complete speech bubble.
  await waitText(pb,'pair-phone-speech','找到 TA 啦');
  assert.ok(await pb.eval("!document.getElementById('pair-phone-speech').hidden"));
  await clickPairControl(pb,'test');
  await waitText(pb,'touch-result','找到 TA 啦！试着贴贴，成功啦！这次没扣次数。');
  await until(()=>pb.eval("document.getElementById('pair-phone-speech').hidden"),'Stale pairing prompt remained after successful trial');
  await assertBubbleAvoidance(pb,['touch-result']);
  const earlyFrame=await until(()=>receive(pa),'A rendered B free trial immediately after pairing');
  await Promise.all([usage(a,0),usage(b,0)]);
  const trialClip=await pb.eval(`(() => {
    const r=['touch-result'].map(id=>document.getElementById(id).getBoundingClientRect());
    const p=__pet.cat.root.position.clone().set(__pet.cat.root.position.x,__pet.cat.root.position.y+.6,0).project(__pet.camera);
    const cx=(p.x+1)*innerWidth/2,cy=(1-p.y)*innerHeight/2;
    const x=Math.max(0,Math.floor(Math.min(cx-100,...r.map(v=>v.left))-12));
    const y=Math.max(0,Math.floor(Math.min(cy-100,...r.map(v=>v.top))-12));
    const right=Math.min(innerWidth,Math.ceil(Math.max(cx+100,...r.map(v=>v.right))+12));
    const bottom=Math.min(innerHeight,Math.ceil(Math.max(cy+100,...r.map(v=>v.bottom))+12));
    return {x,y,width:right-x,height:bottom-y,scale:1};
  })()`);
  const trialShot=await pb.call('Page.captureScreenshot',{format:'png',clip:trialClip});
  writeFileSync('aria-genuine-concurrent-bubbles.png',Buffer.from(trialShot.data,'base64'));


  // Call the same async Settings action as the button and await its native IPC.
  // Visibility is session-only and deliberately absent from getSettings().
  await b.eval("set('visible',false)");
  await until(async()=>await online(a)&&await online(b),'Hidden B stayed online');
  await tapCat(pa,true);
  await waitText(pa,'touch-result','TA 的小猫不方便接信，这次没扣次数。');
  await Promise.all([usage(a,0),usage(b,0)]);
  await sleep(1100);
  await clickPairControl(pa,'test');
  await waitText(a,'testCuddleStatus','TA 的桌宠未显示');
  await Promise.all([usage(a,0),usage(b,0)]);
  await b.eval("set('visible',true)");
  await sleep(1100);
  // The first visible free test must still be available after the failed attempt.
  const trials=[{direction:'B → A',frame:earlyFrame,used:0,genuineMergedPairFeedback:true}];
  for(const [from,fromPet,to,direction] of [[a,pa,pb,'A → B']]){
    await clickPairControl(fromPet,'test');
    await waitText(fromPet,'touch-result','试着贴贴，成功啦');
    await waitText(from,'testCuddleStatus','测试成功，TA 已收到');
    const frame=await until(()=>receive(to),'Peer rendered free test '+direction);
    await Promise.all([usage(a,0),usage(b,0)]);
    trials.push({direction,frame,used:0});
  }
  await sleep(1100);
  await a.eval("document.getElementById('moreSettings').open=true;document.getElementById('pairManagement').open=true");
  await click(a,'testCuddle');await waitText(a,'testCuddleStatus','本机已用过免费测试');
  await a.eval("document.getElementById('pairManagement').open=false;document.getElementById('moreSettings').open=false");
  // Use real Chromium input on paired installed clients. Watch B continuously
  // rather than sampling once, since a spurious animation could otherwise finish.
  await catPoint(pb);
  await pb.eval(`(() => {
    const watch=window.__gestureWatch={frames:0,cuddles:0,id:0};
    const frame=()=>{watch.frames++;if(__pet.brain.state==='cuddle')watch.cuddles++;watch.id=requestAnimationFrame(frame);};
    watch.id=requestAnimationFrame(frame);
  })()`);
  try {
    await tapCat(pa,false,false);
    await until(()=>pa.eval("['pet','chin','tail','belly','annoyed'].includes(__pet.brain.state)"),'Single click did not pet locally');
    await sleep(1100);
    await Promise.all([usage(a,0),usage(b,0)]);
    await localStroke(pa);
    await sleep(1100);
    await Promise.all([usage(a,0),usage(b,0)]);
    await localStroke(pa,true);
    await sleep(1100);
    await Promise.all([usage(a,0),usage(b,0)]);
    // Invoke the real tray menu callbacks via the isolated test-only hook.
    // Both must render on A without any remote animation or quota changes on B.
    for (const [action, state] of [['pet','pet'],['cuddle','cuddle']]) {
      await catPoint(pa);
      assert.equal(await pa.eval(`window.pet.qaLocalTrayAction(${JSON.stringify(action)})`),true);
      await until(()=>pa.eval(`__pet.brain.state===${JSON.stringify(state)}`),'Tray local animation missing: '+action);
      await sleep(1100);
      await Promise.all([usage(a,0),usage(b,0)]);
    }
    await sleep(1100);
    await catPoint(pa);
    const watch=await pb.eval('({frames:__gestureWatch.frames,cuddles:__gestureWatch.cuddles})');
    assert.ok(watch.frames>0,'Receiver had no rendered frames during gesture exercise');
    assert.equal(watch.cuddles,0,'Local gesture or tray demo triggered remote animation');
  } finally { await pb.eval('cancelAnimationFrame(__gestureWatch.id)').catch(()=>{}); }
  console.log('Single click, stroke, stroke-to-drag and both tray demos: local only; zero remote animation/usage');

  // Keep B's actual pointer held across A's send and the relay's reply.
  const held = await catPoint(pb);
  const moveTo = {x:held.x+24, y:held.y-15};
  const resumeAt = {x:held.x+48,y:held.y-24};
  const pointerB = (type, point, down) => pb.call('Input.dispatchMouseEvent',{
    type,...point,buttons:down?1:0,button:type==='mouseMoved'?'none':'left',
    clickCount:type==='mouseMoved'?0:1,
  });
  const dragState = () => pb.eval('({state:__pet.brain.state,dragging:__pet.brain.dragging,x:__pet.brain.x})');
  const rejected = 'TA 的小猫不方便接信，这次没扣次数。';
  assert.ok(!(await text(pa,'touch-result'))?.includes(rejected),'Sender has stale failure text');
  let dragFeedback;
  try {
    await pointerB('mouseMoved',held,false);
    await pointerB('mousePressed',held,true);
    await pointerB('mouseMoved',moveTo,true);
    await until(async()=>{const s=await dragState();return s.state==='drag'&&s.dragging;},'B must be in a real held drag before A sends');
    await pb.eval(`(() => {
      const watch = window.__dragReceiptQa = {frames:0,interrupted:null,id:0};
      const sample = () => {
        const {state,dragging}=__pet.brain;
        watch.frames++;
        if (state!=='drag'||!dragging) watch.interrupted ??= {state,dragging};
        watch.id=requestAnimationFrame(sample);
      };
      watch.id=requestAnimationFrame(sample);
    })()`);
    await tapCat(pa);
    await waitText(pa,'touch-result',rejected);
    dragFeedback=await text(pa,'touch-result');
    const before=await dragState();
    assert.equal(before.state,'drag');
    assert.equal(before.dragging,true);
    await pointerB('mouseMoved',resumeAt,true);
    await until(async()=>{
      const s=await dragState();
      return s.state==='drag'&&s.dragging&&Math.abs(s.x-before.x)>.05;
    },'B must still be able to move the held cat after A gets the reply');
    await Promise.all([usage(a,0),usage(b,0)]);
    const watch=await pb.eval(`(() => {
      const w=window.__dragReceiptQa;cancelAnimationFrame(w.id);
      return {frames:w.frames,interrupted:w.interrupted};
    })()`);
    assert.ok(watch.frames>0,'B renderer did not actually paint while held');
    assert.equal(watch.interrupted,null,'B drag was interrupted or a cuddle frame was played while held');
    console.log('Held B drag survived A touch, no receipt/debit, and B still moves:', JSON.stringify({frames:watch.frames,feedback:dragFeedback}));
  } finally {
    await pb.eval('window.__dragReceiptQa && cancelAnimationFrame(window.__dragReceiptQa.id)').catch(()=>{});
    await pointerB('mouseReleased',resumeAt,false).catch(()=>{});
  }
  await until(async()=>{const s=await dragState();return !s.dragging && s.state!=='drag';},'B should exit drag after mouse-up');
  await sleep(1300);
  await Promise.all([usage(a,0),usage(b,0)]);
  await tapCat(pa);await waitText(pa,'touch-result','TA 已收到');
  const normalFrame=await until(()=>receive(pb),'Peer rendered normal touch');
  await Promise.all([usage(a,1),usage(b,1)]);
  await sleep(900);
  await Promise.all([usage(a,1),usage(b,1)]); // no late duplicate debit
  const signals=[];
  for(const [source,target,key,label,count] of [
    [pa,pb,'miss-you','贴贴',2], [pb,pa,'cheer','加油',3], [pa,pb,'goodnight','晚安',4],
  ]){
    await sleep(1100);
    await sendFromCatMenu(source,key);
    await waitText(source,'touch-result','TA 已收到「'+label+'」');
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
  // Capture the paired state after real confirmed deliveries, before closing B.
  // Settings are shown by a real BrowserWindow; check the simplified fields.
  await until(()=>b.eval(`(() => {
    const visible=id=>{const el=document.getElementById(id);return !!el&&!el.closest('[hidden],details:not([open])')&&el.getBoundingClientRect().height>0;};
    return visible('pairRoster')&&visible('pairAllowance')&&!visible('relayUrl')&&
      document.getElementById('pairPeerStatus').textContent==='在线'&&state.relay.trialUsed===4;
  })()`),'Paired settings lack essential status or expose the technical URL');
  await b.call('Page.bringToFront');
  await sleep(500);
  try {
    const shot=await b.call('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
    writeFileSync('aria-settings-paired.png',Buffer.from(shot.data,'base64'));
  } catch (err) {
    console.warn('CDP paired screenshot unavailable; falling back to Windows capture',err.message);
    const {x,y,w,h,dpr}=await b.eval('({x:screenX,y:screenY,w:outerWidth,h:outerHeight,dpr:devicePixelRatio})');
    const [sx,sy,sw,sh]=[x,y,w,h].map(n=>Math.round(n*dpr));
    const capture=`Add-Type -AssemblyName System.Drawing; $bmp=New-Object System.Drawing.Bitmap(${sw},${sh}); $g=[System.Drawing.Graphics]::FromImage($bmp); try { $g.CopyFromScreen(${sx},${sy},0,0,$bmp.Size); $bmp.Save('aria-settings-paired.png',[System.Drawing.Imaging.ImageFormat]::Png) } finally { $g.Dispose(); $bmp.Dispose() }`;
    execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',capture],{timeout:10000});
  }
  await pb.eval('window.pet.quit(); true').catch(()=>{});
  await until(()=>a.eval("state.relay.status==='connected' && !state.relay.peerOnline"),'A detects B closed');
  await sleep(1100);
  await tapCat(pa);await waitText(pa,'touch-result','TA 的小猫不在线，这次没扣次数。');await usage(a,4);
  await dockLeft(pa);
  await verifyRestingInNest(pa);
  await moveNestOccupant(pa,false);
  await moveNestOccupant(pa,true);
  await verifyRestingInNest(pa);
  await moveNestOccupant(pa,false);
  await usage(a,4); // dragging doesn't send to the other device
  await a.eval("document.getElementById('licenseCode').value='qa-not-a-code'");
  await click(a,'redeemCode');
  await until(()=>a.eval("document.getElementById('freeCodeFeedback').textContent.includes('验证码无效') && !redeemBusy"),'Invalid code should be rejected by actual Worker');
  assert.equal(await value(a,'licenseCode'),'qa-not-a-code');
  await usage(a,4);
  const validCode = process.env.ARIA_QA_TRIAL_CODE;
  assert.equal(validCode?.length,7,'QA must exercise seven-character manual entry');
  await a.eval(`document.getElementById('licenseCode').value=${JSON.stringify(validCode)}`);
  await click(a,'redeemCode');
  await until(()=>a.eval("state.relay.unlocked===true && document.getElementById('licenseCode').value==='' && document.getElementById('publicFreeCode').hidden"),'Valid manually entered code did not unlock');
  console.log('Blank input, unpaired guard, invalid-code rejection and manual valid redemption verified');
  const result={relay:'real Worker in local Wrangler on 127.0.0.1; two installed Windows clients',desktopPhoneFullClipboardCopy:true,repeatedTapReusedSameInvite:true,invite72HourDeadlineAndDateLabel:true,inviteReissueAndCopy:true,expiredInviteRejected:true,desktopFullInviteJoin:true,desktopTrialButtons:true,bothOnline:true,hidden:{used:0,freeTestAvailableAfterShow:true},trials,repeatedTestRejected:true,dragWhileReceiving:{feedback:dragFeedback,usedDuringDrag:0,usedAfterReleaseAndResend:1,receivedFrameAfterRelease:normalFrame},gestureIsolation:{singleLocalOnly:true,strokeLocalOnly:true,strokeThenDragLocalOnly:true,trayPetLocalOnly:true,trayCuddleDemoLocalOnly:true,doubleClickOneDelivery:true},normal:{frame:normalFrame,used:1},signals,leftNestSaved:true,nestRestLeaveReenter:true,offline:{used:4,feedback:'TA 的小猫不在线，这次没扣次数。'},manualCodeRedemption:true,productionChanged:false};
  writeFileSync('aria-pair-e2e-results.json',JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
}finally{for(const c of conns)c.close()}
