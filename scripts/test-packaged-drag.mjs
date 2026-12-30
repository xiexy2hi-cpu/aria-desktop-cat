import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import {execFileSync} from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const port = process.env.CDP_PORT || 9241;
async function until(fn, label, ms = 8000) {
  const end = Date.now() + ms;
  let result;
  let failure;
  while (Date.now() < end) {
    try { result = await fn(); if (result) return result; } catch (e) { failure = e; }
    await wait(35);
  }
  throw new Error(label + (failure ? ': ' + failure.message : ''));
}
const target = await until(async () => {
  const pages = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
  return pages.find(p => p.type === 'page' && p.url.endsWith('/renderer/index.html'));
}, 'Packaged pet window not found', 25000);

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});
let id = 0;
const pending = new Map();
ws.addEventListener('message', (e) => {
  const packet = JSON.parse(e.data);
  const entry = pending.get(packet.id);
  if (!entry) return;
  pending.delete(packet.id);
  clearTimeout(entry.timer);
  if (packet.error) entry.reject(new Error(JSON.stringify(packet.error)));
  else entry.resolve(packet.result);
});
function call(method, params) {
  return new Promise((resolve, reject) => {
    const key = ++id;
    const timer = setTimeout(() => {
      pending.delete(key);
      reject(new Error(method + ' timed out'));
    }, 3500);
    pending.set(key, {resolve, reject, timer});
    ws.send(JSON.stringify({id:key, method, params}));
  });
}
async function evaluate(expression) {
  const r = await call('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true});
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
}
const mouse = (type, x, y, held) => call('Input.dispatchMouseEvent', {
  type, x, y, buttons: held ? 1 : 0,
  button: type === 'mouseMoved' ? 'none' : 'left',
  clickCount: type === 'mouseMoved' ? 0 : 1,
});
const out = process.env.ARIA_DRAG_SHOTS;
if (out) mkdirSync(out, {recursive:true});
const inspect = (direction='') => evaluate(`(() => {
  const {brain,cat,renderer,scene,camera} = __pet;
  const state = {
    state:brain.state, x:cat.root.position.x, y:cat.root.position.y, roll: cat.root.rotation.z,
    sprite:Object.entries(cat.debug.tex).find(([,t])=>t===cat.quad.material.map)?.[0],
    scale:cat.quad.scale.y,
  };
  const sign = ${JSON.stringify(direction === 'right' ? 1 : direction === 'left' ? -1 : 0)};
  if (sign && state.sprite === 'hang' && sign * state.x > 1 && state.y > 1 && sign * state.roll < -.009) {
    // Read the live WebGL canvas in the same tick as the validated pose.
    renderer.render(scene,camera);
    const stage=renderer.domElement;
    const center=cat.root.position.clone(); center.y+=.65; center.project(camera);
    const w=Math.min(580,stage.width), h=Math.min(400,stage.height);
    const x=Math.round(Math.max(0,Math.min(stage.width-w,(center.x*.5+.5)*stage.width-w/2)));
    const y=Math.round(Math.max(0,Math.min(stage.height-h,(.5-center.y*.5)*stage.height-h/2)));
    const shot=document.createElement('canvas'); shot.width=w; shot.height=h;
    const ctx=shot.getContext('2d');
    ctx.fillStyle='#eef4fb'; ctx.fillRect(0,0,w,h);
    ctx.drawImage(stage,x,y,w,h,0,0,w,h);
    state.png=shot.toDataURL('image/png').split(',')[1];
  }
  return state;
})()`);
function save(name, state) {
  if (out && state.png) writeFileSync(join(out,name), Buffer.from(state.png,'base64'));
  delete state.png;
}

try {
  await until(() => evaluate('window.__pet?.cat.ready && Boolean(window.__pet?.cat.debug.tex.hang)'), 'Drag sprite did not load');
  // Exercise the actual feed command and observe each frame naturally in
  // the installed renderer. Capture from the same WebGL tick as the frame
  // identity and hit bounds, rather than judging a static source image.
  await evaluate(`(() => {
    const {brain,cmd}=__pet;
    brain.tonightAwake=true; brain.silent=false; brain.x=0; brain.y=0;
    cmd({cmd:'feed'}); return brain.state;
  })()`);
  const eating = {};
  for (const name of ['eat_1','eat_2','eat_3']) {
    const s=await until(()=>evaluate(`(() => {
      const {brain,cat,renderer,scene,camera}=__pet;
      const name=Object.entries(cat.debug.tex).find(([,t])=>t===cat.quad.material.map)?.[0];
      if (brain.state!=='eat'||name!==${JSON.stringify(name)}) return false;
      const uv=cat.quad.material.map.userData.hitBounds;
      if (!uv) return false;
      renderer.render(scene,camera);
      const stage=renderer.domElement;
      const center=cat.root.position.clone(); center.y+=.65; center.project(camera);
      const w=Math.min(460,stage.width), h=Math.min(340,stage.height);
      const x=Math.round(Math.max(0,Math.min(stage.width-w,(center.x*.5+.5)*stage.width-w/2)));
      const y=Math.round(Math.max(0,Math.min(stage.height-h,(.5-center.y*.5)*stage.height-h/2)));
      const shot=document.createElement('canvas'); shot.width=w;shot.height=h;
      const ctx=shot.getContext('2d');
      ctx.fillStyle='#fffaf4';ctx.fillRect(0,0,w,h);ctx.drawImage(stage,x,y,w,h,0,0,w,h);
      return {sprite:name,left:uv.left,right:uv.right,bottom:uv.bottom,top:uv.top,
        scale:cat.quad.scale.y,png:shot.toDataURL('image/png').split(',')[1]};
    })()`),'Eating frame did not play naturally: '+name,4500);
    save('Aria-eating-'+name+'.png',s);eating[name]=s;
  }
  const [e1,e2,e3]=['eat_1','eat_2','eat_3'].map(n=>eating[n]);
  assert.ok(Math.max(e1.bottom,e2.bottom,e3.bottom)-Math.min(e1.bottom,e2.bottom,e3.bottom)<=3/512,
    'Eating frames do not share a foot baseline: '+JSON.stringify(eating));
  assert.ok(Math.abs((e3.top-e3.bottom)-(e1.top-e1.bottom))<.025,
    'The lowered third pose still appears larger than the first: '+JSON.stringify(eating));
  assert.ok(e2.top>e1.top+.05,'Natural head lift was lost');
  assert.ok((e3.right-e3.left)/(e1.right-e1.left)>.89 && (e3.right-e3.left)/(e1.right-e1.left)<.95,
    'The larger third artwork was not proportionally corrected');
  assert.ok(Object.values(eating).every(v=>Math.abs(v.scale-1)<.02),'Frame correction distorted world scale');
  if(out)writeFileSync(join(out,'aria-eating-calibration.json'),JSON.stringify({eating,footAligned:true,naturalHeadLift:true},null,2));
  console.log('Actual installed eating frame calibration: '+JSON.stringify(eating));
  const {x,y} = await evaluate(`(() => {
    const {brain,cat,camera} = __pet;
    brain.tonightAwake=true; brain.x=0; brain.y=0; brain.setState('sit', 120);
    const point=cat.root.position.clone().set(0,1.02,0).project(camera);
    return {x:Math.round((point.x*.5+.5)*innerWidth), y:Math.round((.5-point.y*.5)*innerHeight)};
  })()`);
  await evaluate(`(() => {
    window.__dragQA=[];
    for (const type of ['pointerdown','pointermove','pointerup','pointercancel','gotpointercapture','lostpointercapture','blur','focus','resize','visibilitychange']) {
      window.addEventListener(type,event=>{
        if(window.__dragQA.length>=90)return;
        window.__dragQA.push({type,x:event.clientX,y:event.clientY,id:event.pointerId,buttons:event.buttons,
          target:event.target?.tagName??'',state:__pet.brain.state,visible:document.visibilityState,focused:document.hasFocus()});
      },true);
    }
    return true;
  })()`);
  // First click must still work after a long stationary hover: the old
  // four-second interval forced the native pet window back into pass-through.
  await mouse('mouseMoved', x, y, false);
  await until(()=>evaluate('__pet.interactive'), 'Cat did not become interactive on hover');
  await wait(4600);
  assert.equal(await evaluate('__pet.interactive'),true,'Stationary hover lost interactivity');
  await mouse('mousePressed', x, y, true);
  await mouse('mouseReleased', x, y, false);
  await until(()=>evaluate("__pet.brain.state==='pet'"),'First stationary-hover click did not pet the cat');
  await evaluate("__pet.brain.x=0; __pet.brain.y=0; __pet.brain.setState('sit',120)");
  await mouse('mouseMoved', Math.max(8,x-200), Math.max(8,y-150), false);
  await until(()=>evaluate('!__pet.interactive'),'Transparent desktop outside the cat intercepted the mouse');
  await mouse('mouseMoved', x, y, false);
  await mouse('mousePressed', x, y, true);
  await mouse('mouseMoved',x,y-22,true);
  await until(async () => { const s=await inspect(); return s.state==='drag' && s.sprite==='hang'; }, 'Mouse down did not render lifted pose');
  const dims=await evaluate('({width:innerWidth,height:innerHeight})');
  const swing=Math.min(150,Math.round(dims.width*.21)), up=Math.min(170,Math.round(dims.height*.24));
  const yHeld=Math.max(30,y-up);
  const sample=async(direction,from,to) => {
    const sign=direction==='right'?1:-1;
    let found=null;
    const states=[];
    for(let i=1;i<=24;i++){
      const at=Math.round(from+(to-from)*Math.min(i/18,1));
      await mouse('mouseMoved',at,yHeld,true);
      // Lean is a transient response to velocity; observe the moving sprite frame, not a stationary pose seconds later.
      await evaluate('new Promise(requestAnimationFrame)');
      const s=await inspect(out?direction:'');states.push({x:s.x,y:s.y,roll:s.roll,state:s.state,sprite:s.sprite});
      if(s.state==='drag'&&s.sprite==='hang'&&sign*s.x>1&&s.y>1&&sign*s.roll<-.009&&!found)found=s;
    }
    const events=found?[]:await evaluate('window.__dragQA');
    assert.ok(found,direction+' drag did not follow and lean: '+JSON.stringify({states,events}));
    return found;
  };
  const right=await sample('right',x,x+swing);
  const left=await sample('left',x+swing,x-swing);
  save('Aria-drag-right.png',right);save('Aria-drag-left.png',left);
  await mouse('mouseReleased', x-swing, yHeld, false);
  const fall=await until(async () => { const s=await inspect(); return s.state==='fall' && s.sprite==='fall' && s; }, 'Mouse release did not render falling frame');
  const landed=await until(async () => { const s=await inspect(); return s.state==='sit' && s.y===0 && s; },'Cat did not return to desktop');
  assert.equal(landed.roll,0); assert.ok(Math.abs(landed.scale-1)<.02);
  for(let i=0;i<5;i++){ await wait(35); const s=await inspect(); assert.equal(s.y,0); assert.ok(Math.abs(s.scale-1)<.02); }
  const ghost = () => evaluate("document.querySelector('#desktop-nest-preview').hidden");
  const savedNest = () => evaluate('window.pet.getPetSettings().then(settings=>settings.nest)');
  const initiallySaved = await savedNest();
  assert.equal(await ghost(), true);
  const landedAt = await evaluate(`(() => {
    const {cat, camera} = __pet;
    const p = cat.root.getWorldPosition(cat.root.position.clone());
    p.y += .62;
    p.project(camera);
    return {x:Math.round((p.x*.5+.5)*innerWidth), y:Math.round((.5-p.y*.5)*innerHeight)};
  })()`);
  await mouse('mouseMoved', landedAt.x, landedAt.y, false);
  await mouse('mousePressed', landedAt.x, landedAt.y, true);
  await mouse('mouseMoved', 12, Math.round(y / 2), true);
  await until(async () => !(await ghost()), 'Edge drag did not show nest preview');
  assert.deepEqual(await savedNest(), initiallySaved);
  await mouse('mouseMoved', x, Math.round(y / 2), true);
  await until(ghost, 'Nest preview did not clear away from edge');
  await mouse('mouseMoved', 12, Math.round(y / 2), true);
  await until(async () => !(await ghost()), 'Returning to edge did not redraw preview');
  await mouse('mouseReleased', 12, Math.round(y / 2), false);
  await until(ghost, 'Nest preview did not clear on release');
  const nest = await until(async () => {
    const placed = await savedNest();
    return placed?.edge === 'left' && placed;
  }, 'Valid edge drop was not saved');
  // While unpaired, the settings entry should be reachable from the cat
  // with a single context-menu gesture and a direct button, not via the tray.
  await until(()=>evaluate("__pet.brain.state==='sit' && !__pet.brain.dragging && __pet.brain.y===0"),'Nest cat did not settle before right-click');
  const center=await evaluate(`(() => {
    const {cat,camera}=__pet;
    const q=cat.quad;const uv=q.material.map.userData.hitBounds;
    const p=cat.root.position.clone().set(((uv.left+uv.right)/2-.5)*q.geometry.parameters.width,((uv.bottom+uv.top)/2-.5)*q.geometry.parameters.height,0).applyMatrix4(q.matrixWorld).project(camera);
    return {x:Math.round((p.x*.5+.5)*innerWidth),y:Math.round((.5-p.y*.5)*innerHeight)};
  })()`);
  await call('Input.dispatchMouseEvent',{type:'mouseMoved',...center,button:'none',buttons:0,clickCount:0});
  await until(()=>evaluate('__pet.interactive'),'Settled cat did not become interactive at right-click point');
  await call('Input.dispatchMouseEvent',{type:'mousePressed',...center,button:'right',buttons:2,clickCount:1});
  await call('Input.dispatchMouseEvent',{type:'mouseReleased',...center,button:'right',buttons:0,clickCount:1});
  const settingsButton=await until(()=>evaluate(`(() => {
    const m=document.getElementById('cat-signal-menu'), b=m?.querySelector('[data-settings]');
    if(m?.hidden || !b || !b.getClientRects().length)return false;
    const r=b.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};
  })()`),'Right-click settings unavailable on unpaired cat').catch(async error=>{throw Error(error.message+' | '+JSON.stringify(await evaluate(`({state:__pet.brain.state,interactive:__pet.interactive,menu:document.getElementById('cat-signal-menu')?.outerHTML,events:window.__dragQA?.slice(-12)})`)))});
  await mouse('mouseMoved',settingsButton.x,settingsButton.y,false);
  await mouse('mousePressed',settingsButton.x,settingsButton.y,true);
  await mouse('mouseReleased',settingsButton.x,settingsButton.y,false);
  await until(async()=>{const p=await(await fetch('http://127.0.0.1:'+port+'/json')).json();return p.some(v=>v.type==='page'&&v.url.endsWith('/renderer/settings.html'));},'One settings click did not open the settings window');
  if(out) {
    const targetSettings=await until(async()=> {
      const pages=await(await fetch('http://127.0.0.1:'+port+'/json')).json();
      return pages.find(v=>v.type==='page'&&v.url.endsWith('/renderer/settings.html'));
    },'Settings target missing');
    const settingsWs=new WebSocket(targetSettings.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{settingsWs.addEventListener('open',resolve,{once:true});settingsWs.addEventListener('error',reject,{once:true})});
    let srid=0;
    const invoke=(method,params={})=>new Promise((resolve,reject)=>{
      const id=++srid;
      const listen=e=>{const v=JSON.parse(e.data);if(v.id!==id)return;clearTimeout(timer);settingsWs.removeEventListener('message',listen);v.error?reject(Error(v.error.message)):resolve(v.result)};
      const timer=setTimeout(()=>{settingsWs.removeEventListener('message',listen);reject(Error(method+' timed out'))},12000);
      settingsWs.addEventListener('message',listen);settingsWs.send(JSON.stringify({id,method,params}));
    });
    try {
      await until(async()=>{const r=await invoke('Runtime.evaluate',{expression:"Boolean(state?.version && document.getElementById('openAtLogin').checked)",returnByValue:true});return r.result.value},'Settings not rendered, ready for screenshot');
      await invoke('Page.bringToFront');
      await wait(500);
      let png;
      try { png=(await invoke('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false})).data; }
      catch(error) {
        console.warn('CDP settings screenshot unavailable; using actual isolated runner desktop capture:',error.message);
        const {result}=await invoke('Runtime.evaluate',{expression:'({x:screenX,y:screenY,w:outerWidth,h:outerHeight,dpr:devicePixelRatio})',returnByValue:true});
        const {x,y,w,h,dpr}=result.value;
        const [sx,sy,sw,sh]=[x,y,w,h].map(n=>Math.round(n*dpr));
        const filename=join(out,'aria-settings-compact.png');
        const script=`Add-Type -AssemblyName System.Drawing; $bmp=New-Object System.Drawing.Bitmap(${sw},${sh}); $g=[System.Drawing.Graphics]::FromImage($bmp); try { $g.CopyFromScreen(${sx},${sy},0,0,$bmp.Size); $bmp.Save('${filename.replaceAll("'","''")}',[System.Drawing.Imaging.ImageFormat]::Png) } finally { $g.Dispose(); $bmp.Dispose() }`;
        execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{timeout:10000});
      }
      if(png)writeFileSync(join(out,'aria-settings-compact.png'),Buffer.from(png,'base64'));
    } finally {settingsWs.close()}
  }
  console.log(JSON.stringify({right,left,fall,landed,nest,stationaryHoverFirstClick:true,unpairedSettingsOpened:true},null,2));
} finally {
  ws.close();
}
