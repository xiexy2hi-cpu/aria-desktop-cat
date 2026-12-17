const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const root = join(__dirname, '..');
const source = (file) => readFileSync(join(root, 'renderer', file), 'utf8').replaceAll('\r', '');

test('recipient has separate timed animation beats for miss-you, cheer, and goodnight', () => {
  const frames=source('catFrames.js');
  const set=frames.slice(frames.indexOf('const SET ='), frames.indexOf('\nconst ALL'));
  const choose=frames.slice(frames.indexOf('  function chooseFrame'), frames.indexOf('  function isIdle'));
  const brain={state:'cuddle',stateT:0,cuddleSignal:null};
  const c=vm.createContext({brain,blinking:false});
  vm.runInContext(set+choose,c);
  const texture=(signal,t)=>{
    brain.cuddleSignal=signal;brain.stateT=t;
    return vm.runInContext('chooseFrame(1/60, 0)',c);
  };
  assert.equal(texture('miss-you',0),'cuddle_1');
  assert.equal(texture('miss-you',1),'cuddle_2');
  assert.equal(texture('cheer',0),'pounce_1');
  assert.equal(texture('cheer',0.3),'pounce_2');
  assert.equal(texture('cheer',0.6),'pounce_3');
  assert.equal(texture('goodnight',0.2),'stretch_1');
  assert.equal(texture('goodnight',0.6),'stretch_2');
  assert.equal(texture('goodnight',1),'sleep_1');
  assert.equal(texture('goodnight',1.35),'sleep_2');
  assert.equal(texture(null,1),'cuddle_2');
});

test('receiver still enters the confirmed cuddle state; goodnight is quiet and plain pet clears signal', () => {
  const behavior=source('behavior.js');
  const body=behavior.slice(behavior.indexOf('  cuddle(signal'),behavior.indexOf('  meow()'));
  const c=vm.createContext({DURATION:{cuddle:[4.2,4.2]}});
  const Brain=vm.runInContext('(class {'+body+'})',c);
  const p=new Brain();
  const events=[];
  p.setState=(name, duration)=>events.push(['state',name,duration]);
  p.spawnHearts=()=>events.push(['hearts']);
  p.spawnSignalFx=signal=>events.push(['effect',signal]);
  p.onSound=sound=>events.push(['sound',sound]);
  p.remotePet('goodnight');
  assert.equal(p.cuddleSignal,'goodnight');
  assert.equal(p.remoteWakeRemaining,4.8);
  assert.deepEqual(events.splice(0),[['state','cuddle',4.8],['effect','goodnight']]);
  p.remotePet('cheer');
  assert.deepEqual(events.splice(0),[['state','cuddle',4.2],['effect','cheer'],['sound','meow']]);
  p.remotePet('miss-you');
  assert.deepEqual(events.splice(0),[['state','cuddle',4.2],['hearts'],['sound','purr']]);
  p.remotePet();
  assert.equal(p.cuddleSignal,null);
  assert.deepEqual(events.splice(0),[['state','cuddle',4.2],['hearts'],['sound','purr']]);
});

test('paired settings present all three fixed phrases without free-text capture',()=>{
  const settings=source('settings.html');
  assert.match(settings,/data-signal-choice="miss-you">♥ 贴贴/);
  assert.match(settings,/data-signal-choice="cheer">✦ 加油/);
  assert.match(settings,/data-signal-choice="goodnight">☾ 晚安/);
});
