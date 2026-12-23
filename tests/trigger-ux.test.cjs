const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const load=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const app=load('renderer/app.js');

test('stationary pointer preserves cat interaction; animated cat moving away and back refreshes hit gate',()=>{
  let catAt=120, phoneAt=-100, open=false, next=false;
  const transitions=[];
  const c=vm.createContext({
    innerWidth:800,innerHeight:600,grab:null,
    catHit:(x,y)=>Math.abs(x-catAt)<20&&y===40,
    phoneHit:(x,y)=>Math.abs(x-phoneAt)<15&&y===40,
    signalMenu:{isOpen:()=>open,inZone:()=>false,close(){open=false}},
    setInteractive(v){if(v!==next){transitions.push(v);next=v}},
  });
  const code=app.slice(app.indexOf('const lastPointer = '),app.indexOf('let lastCuddleSentAt'));
  const funcs=app.slice(app.indexOf('function rememberPointer'),app.indexOf("window.addEventListener('pointermove'"));
  vm.runInContext(code+funcs,c);
  vm.runInContext('rememberPointer({clientX:120,clientY:40}); refreshPointerInteraction()',c);
  for(let i=0;i<600;i++)vm.runInContext('refreshPointerInteraction()',c);
  assert.deepEqual(transitions,[true]);
  catAt=220;
  vm.runInContext('refreshPointerInteraction()',c);
  assert.deepEqual(transitions,[true,false]);
  catAt=120;
  vm.runInContext('refreshPointerInteraction()',c);
  assert.deepEqual(transitions,[true,false,true]);
  catAt=220;phoneAt=120;
  vm.runInContext('refreshPointerInteraction()',c);
  assert.equal(next,true);
  vm.runInContext('lastPointer.inside=false;refreshPointerInteraction()',c);
  assert.equal(next,false);
  vm.runInContext('grab={};refreshPointerInteraction()',c);
  assert.equal(next,true);
  assert.doesNotMatch(app,/setInterval\(\(\) => \{[\s\S]{0,200}setInteractive\(false\)[\s\S]{0,30}4000/);
});

test('desktop settings and native interaction IPC require the desktop main frame; wrong context cannot capture mouse',()=>{
  const source=load('main.js');
  const snippet=source.slice(source.indexOf("ipcMain.on('interactive'"),source.indexOf("ipcMain.on('opacity'"));
  const handlers={}, invokes={};
  const targetFrame={}, desktop={mainFrame:targetFrame}, events=[];
  const c=vm.createContext({
    ipcMain:{on:(name,fn)=>handlers[name]=fn,handle:(name,fn)=>invokes[name]=fn},
    win:{setIgnoreMouseEvents:(...a)=>events.push(a),getContentBounds:()=>({x:100,y:50})},
    interactiveNow:false, console:{log(){}},
    screen:{getCursorScreenPoint:()=>({x:130,y:70})},
    isDesktopPetSender:e=>e.sender===desktop&&e.senderFrame===targetFrame,
    openSettings:()=>events.push('settings'),
  });
  vm.runInContext(snippet,c);
  const wrong={sender:desktop,senderFrame:{}},right={sender:desktop,senderFrame:targetFrame};
  handlers.interactive(wrong,true);handlers['desktop-open-settings'](wrong);
  assert.deepEqual(events,[]);
  assert.throws(()=>invokes['desktop-pointer'](wrong),/只能/);
  handlers.interactive(right,true);handlers.interactive(right,true);
  handlers['desktop-open-settings'](right);
  handlers.interactive(right,false);
  assert.deepEqual(events.map(v=>typeof v==='string'?v:JSON.parse(JSON.stringify(v))),[[false],'settings',[true,{forward:true}]]);
  assert.deepEqual({...invokes['desktop-pointer'](right)},{x:30,y:20});
});
