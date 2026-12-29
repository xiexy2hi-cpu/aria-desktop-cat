const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const load = p => fs.readFileSync(require('node:path').join(__dirname, '..', p), 'utf8').replace(/\r/g, '');

function setup({ edgeDrop = () => null, nestPreview = { move() {}, hide() {} }, nestAt = null, nestAnchor = null, nestOccupied = false, nestDrop = (point,w,h,ppu) => {const anchor=edgeDrop(point.x,point.y,w,h,ppu);return anchor ? {anchor,occupied:true} : null;} } = {}) {
  const app = load('renderer/app.js');
  const behavior = load('renderer/behavior.js');
  const frames = load('renderer/catFrames.js');
  const events = new Map(), sounds = [], assigned = [], saved = [];
  const vec = () => ({set() {}});
  let sent = 0, pet = 0, frame;
  const c = vm.createContext({DEFAULT_POSE: {}, console});
  vm.runInContext(behavior.replace(/^import .*;$/gm, '').replaceAll('export ', '') + '\nthis.Brain = PetBrain', c);
  const brain = Object.assign(Object.create(c.Brain.prototype), {
    dragging:false,dragAngle:0,dragAngularVelocity:0,dragStretch:0,earTime:0,tailTime:0,touchGap:Infinity,
    state:'sit',nestHomeX:null,profile:{id:'nap'},endPounce(){},hideFood(){},fxUpdate(){},
    pose: {}, x: 0, y: 0, bounds: 8, pet: () => pet++, spawnHearts(){}, onSound: s => sounds.push(s),
  });
  Object.assign(c, {
    opacity:1,hitZone:()=> 'head', scaleSetting:1, clearTimeout,setTimeout,details(){},
    brain, nestDrop, nestAt, nestAnchor, nestOccupied, nestPad:{ getBoundingClientRect:()=>({left:15,right:130,top:300,bottom:330}) }, nestPreview, ppu:66, innerWidth:1600,innerHeight:900,
    window: {innerWidth:1600, innerHeight:900, addEventListener:(k,f)=>events.set(k,f), pet:{saveNest:(anchor,occupied)=>saved.push(occupied===undefined?anchor:{anchor,occupied})}},
    assignNest: (anchor,initial,occupied) => {assigned.push(anchor);c.nestOccupied=occupied??true;}, catHit: () => true, phoneHit: () => false,
    screenToWorld: (x, y) => ({x: x / 66, y: (400 - y) / 66}),
    cat: {root: {position: {x: 0, y: 0}}},
    signalMenu: {contains:() => false, close() {}, isOpen:() => false},
    desktopPairControls: {dismiss(){},dismissMenu(){},pointerMoved(){},containsTarget:()=>false,menuAt:()=>false},
    setInteractive() {}, sendLocalCuddle: () => sent++,
    pose: brain.pose, ready: true, blinkEnabled: false, blinking: 0, lastFlip: false, QUAD_Y: 0,
    WORLD: 1.62, setFrame: f => frame = f, root: {position: vec(), rotation:{},scale:{setScalar(){}}},
    quad: {scale: vec(), position: {}, rotation: {}},
    shadow: {position: vec(), scale: vec(), material: {}},
  });
  for(const file of ['clicks','strokes']) vm.runInContext(load('renderer/'+file+'.js').replaceAll('export ',''), c);
  vm.runInContext(app.slice(app.indexOf('let grab = null;'), app.indexOf('let lastCuddleSentAt')) +
    app.slice(app.indexOf('const clicks ='), app.indexOf('// ---------------- 与主进程通信', app.indexOf('function moveGrab'))), c);
  vm.runInContext(frames.slice(frames.indexOf('  function chooseFrame'), frames.indexOf('  return {\n    root,\n    shadow')), c);
  const fire = (kind, x, y, id = 1, buttons, trusted = true) => events.get(kind)({pointerId:id, timeStamp:performance.now(), isTrusted:trusted, button:0, buttons, clientX:x, clientY:y, target:{setPointerCapture(){}}});
  return {fire, brain, c, sounds, assigned, saved, render: () => { c.applyPose(1/60, 1); return frame; }, counts: () => ({sent,pet})};
}
test('packaged renderer path lifts, follows both directions, and falls without rebound', () => {
  const {fire, brain, c, render, sounds, counts} = setup();
  fire('pointerdown', 0, 365);
  assert.equal(render(), 'sit_1');
  fire('pointermove', 90, 245);
  const tick = () => brain.update(1/60,new Date(2026,1,1,12),1);
  tick();
  assert.ok(Math.abs(brain.dragTargetY - 120/66) < 1e-8); // The mouse does not snap to the cat's feet.
  assert.equal(render(), 'hang');
  for(let i=0;i<10;i++)tick();render();
  assert.ok(c.root.rotation.z < -0.04);
  fire('pointermove', -90, 245);
  for (let i=0; i<15; i++) tick();
  assert.ok(brain.x < 0);
  assert.equal(render(), 'hang');
  assert.ok(c.root.rotation.z > 0.02);
  fire('pointerup', -90, 245);
  tick();assert.equal(render(), 'fall');
  for (let i=0; i<120 && brain.state==='fall'; i++) brain.stepFall(1/60);
  assert.equal(brain.y, 0);
  assert.equal(brain.pose.y, 0);
  assert.equal(render(), 'land');
  for(let i=0;i<35;i++)tick();
  assert.equal(render(), 'sit_1');
  assert.equal(brain.squashT, undefined);
  assert.deepEqual(sounds, ['thud']);
  assert.deepEqual(counts(), {sent:0, pet:0});
});
test('returning to the starting point and cancellation do not send a touch; a single click only pets locally', async () => {
  const {fire, brain, counts} = setup();
  fire('pointerdown', 0, 365);
  fire('pointermove', 60, 365);
  fire('pointermove', 0, 365);
  fire('pointerup', 0, 365);
  assert.equal(brain.state, 'fall');
  brain.stepFall(1/60);
  assert.deepEqual(counts(), {sent:0,pet:0});
  fire('pointerdown', 0, 365);
  fire('pointercancel', 0, 365);
  assert.equal(brain.dragging, false);
  fire('pointerdown', 0, 365);
  fire('pointerup', 2, 366);
  await new Promise(r=>setTimeout(r,550));
  assert.deepEqual(counts(), {sent:0,pet:1});
});

test('nest ghost follows only valid drop edges, clears when leaving or releasing, and saves only on a valid release', async () => {
  const { edgeDrop, nestWorld } = await import('../renderer/nest.mjs');
  const { mountNestPreview, nestLift } = await import('../renderer/nest-preview.mjs');
  const ghost = {style:{}, setAttribute(k,v){this[k]=v;}};
  const pad = {ownerDocument:{createElement:tag=>{assert.equal(tag,'div');return ghost;}},
    insertAdjacentElement(where,elem){assert.equal(where,'afterend');assert.equal(elem,ghost);}};
  const preview = mountNestPreview(pad, (x,y) => ({x:x*66+800, y:896-y*66}));
  const {fire, saved, assigned, counts} = setup({ edgeDrop, nestPreview:preview });
  const down=()=>fire('pointerdown',800,700);
  assert.equal(ghost.id,'desktop-nest-preview');
  assert.equal(ghost['aria-hidden'],'true');
  assert.equal(ghost.hidden,true);

  down();
  fire('pointermove',802,699); // not beyond drag threshold
  assert.equal(ghost.hidden,true);
  fire('pointermove',10,330,2); // not the captured pointer
  assert.equal(ghost.hidden,true);
  fire('pointermove',10,330);
  assert.equal(ghost.hidden,false);
  assert.equal(ghost.style.left,'272px');
  assert.equal(ghost.style.width,'118px');
  const expected=edgeDrop(10,330,1600,900,66);
  assert.equal(ghost.style.top,(896-nestLift(nestWorld(expected,8,900,66),900,66)*66)+'px');
  assert.deepEqual(saved,[]);
  assert.deepEqual(assigned,[]);

  fire('pointermove',1590,330);
  assert.equal(ghost.style.left,'1328px');
  fire('pointermove',1601,330); // off screen via pointer capture
  assert.equal(ghost.hidden,true);
  fire('pointermove',800,859); // ordinary taskbar-area drag
  assert.equal(ghost.hidden,true);
  fire('pointermove',10,330);
  fire('pointerleave',10,330);
  assert.equal(ghost.hidden,true);
  fire('pointermove',10,330);
  fire('pointercancel',10,330);
  assert.equal(ghost.hidden,true);
  assert.deepEqual(saved,[]);

  down();
  fire('pointermove',1100,8);
  assert.equal(ghost.hidden,false);
  fire('pointerup',800,700); // release event can land at a new position
  assert.equal(ghost.hidden,true);
  assert.deepEqual(saved,[]);

  down();
  fire('pointermove',10,330);
  fire('pointerup',10,330);
  assert.equal(ghost.hidden,true);
  assert.deepEqual(assigned,[expected]);
  assert.deepEqual(saved,[expected]);
  assert.deepEqual(counts(),{sent:0,pet:0});
});

test('temporary pointer capture loss does not drop Aria while the left button is still held', () => {
  const {fire,brain,counts}=setup();
  fire('pointerdown',0,365,1,1);
  fire('lostpointercapture',15,245,1,1);
  fire('pointermove',90,245,1,1);
  assert.equal(brain.state,'drag');
  for(let i=0;i<18;i++)brain.stepDrag(1/60);
  assert.ok(brain.x>1);
  fire('pointerup',90,245,1,0);
  assert.equal(brain.state,'fall');
  assert.deepEqual(counts(),{sent:0,pet:0});
});
test('a missed release or an interrupted tap does not send a touch or place a nest', () => {
  const anchor={edge:'left',position:.3};
  const {fire,brain,saved,counts}=setup({edgeDrop:()=>anchor});
  fire('pointerdown',0,365,1,1);
  fire('lostpointercapture',0,365,1,1);
  fire('pointermove',91,245,1,0);
  assert.equal(brain.dragging,false);
  assert.deepEqual(saved,[]);
  fire('pointerdown',0,365,1,1);
  fire('lostpointercapture',0,365,1,1);
  fire('pointerup',0,365,1,0);
  assert.deepEqual(saved,[]);
  assert.deepEqual(counts(),{sent:0,pet:0});
});


test('leave and re-enter the same displayed bed with real renderer pointer handlers', async () => {
  const {nestDrop}=await import('../renderer/nest.mjs');
  const nestAnchor={edge:'left',position:.4};
  const {fire,brain,c,saved}=setup({nestDrop,nestAnchor,nestAt:{x:-8,y:4},nestOccupied:true});
  fire('pointerdown',65,270);
  fire('pointermove',500,270);
  fire('pointercancel',500,270);
  assert.deepEqual(saved,[]);
  assert.equal(brain.x,-8);
  fire('pointerdown',65,270);
  fire('pointermove',400,230);
  fire('pointerup',400,230);
  assert.deepEqual(saved,[{anchor:nestAnchor,occupied:false}]);
  assert.ok(brain.x>-8);
  fire('pointerdown',400,230);
  fire('pointermove',65,268);
  fire('pointerup',65,268);
  assert.deepEqual(saved,[{anchor:nestAnchor,occupied:false},{anchor:nestAnchor,occupied:true}]);
  assert.equal(c.nestOccupied,true);
  assert.equal(brain.x,-8);
});

test('a docked cat cannot select walking, running, or pouncing, but can after leaving', () => {
  const {brain}=setup();
  brain.hideFood=()=>{};brain.endPounce=()=>{};brain.startPounce=()=>{};
  brain.setNestHome(-4);
  for(const state of ['walk','run','pounce']) {
    brain.setState(state,60);
    assert.equal(brain.state,'sit');
  }
  for(const state of ['sit','nap','groom','cuddle']) {
    brain.setState(state,60);
    assert.equal(brain.state,state);
  }
  brain.setNestHome(null);
  brain.setState('walk',60);
  assert.equal(brain.state,'walk');
});

test('only a trusted double click sends one remote cuddle; third tap stays local', async () => {
  const {fire,brain,counts}=setup();
  const tap=(trusted=true)=>{fire('pointerdown',0,365,1,1,trusted);fire('pointerup',0,365,1,0,trusted);};
  tap(); tap();
  assert.equal(brain.state,'cuddle');
  assert.deepEqual(counts(),{sent:1,pet:0});
  tap();
  assert.equal(brain.state,'annoyed');
  await new Promise(r=>setTimeout(r,550));
  assert.equal(counts().sent,1);
});
test('untrusted first or second tap cannot send and stroke then drag never sends', () => {
  for(const trusted of [[false,true],[true,false],[false,false]]) {
    const {fire,counts}=setup();
    for(const t of trusted) {
      fire('pointerdown',0,365,1,1,t);fire('pointerup',0,365,1,0,t);
    }
    assert.equal(counts().sent,0);
  }
  const {fire,counts,brain}=setup();
  fire('pointerdown',0,365,1,1);
  fire('pointermove',10,365,1,1);
  fire('pointermove',2,365,1,1);
  assert.equal(counts().pet,1);
  assert.equal(counts().sent,0);
  fire('pointerup',2,365,1,0);
  assert.equal(counts().sent,0);
  brain.touchGap=Infinity;
  fire('pointerdown',0,365,1,1);
  fire('pointermove',10,365,1,1);
  fire('pointermove',2,365,1,1);
  fire('pointermove',60,330,1,1);
  assert.equal(brain.state,'drag');
  fire('pointerup',60,330,1,0);
  assert.equal(counts().sent,0);
});

test('a real held stroke after transient capture loss still pets locally, never sends, and can transition to drag', async () => {
  const {fire,brain,counts}=setup();
  fire('pointerdown',0,365,1,1);
  fire('lostpointercapture',12,365,1,1);
  fire('pointermove',12,365,1,1);
  fire('pointermove',6,365,1,1);
  assert.deepEqual(counts(),{sent:0,pet:1});
  fire('pointermove',55,335,1,1);
  assert.equal(brain.state,'drag');
  fire('pointerup',55,335,1,0);
  await new Promise(r=>setTimeout(r,550));
  assert.deepEqual(counts(),{sent:0,pet:1});
});

test('capture loss without a held reversal cannot turn release or cancellation into a local or remote stroke', async () => {
  for(const kind of ['pointerup','pointercancel']){
    const {fire,counts}=setup();
    fire('pointerdown',0,365,1,1);
    fire('lostpointercapture',12,365,1,1);
    fire('pointermove',12,365,1,1);
    fire(kind,6,365,1,0);
    await new Promise(r=>setTimeout(r,550));
    assert.deepEqual(counts(),{sent:0,pet:0});
  }
});
