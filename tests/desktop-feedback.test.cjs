const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const code = readFileSync(join(__dirname,'../renderer/app.js'),'utf8');
function ui() {
  let now=0;
  const bubble = {hidden:true,textContent:'',dataset:{}};
  const phoneSpeech = {hidden:true,textContent:'',dataset:{}};
  const context = {phoneSpeech, speechUntil:0, dismissPhoneSpeech(){
    phoneSpeech.hidden=true;phoneSpeech.textContent='';delete phoneSpeech.dataset.kind;context.speechUntil=0;
  }};
  const sandbox = vm.createContext(Object.assign(context,{document:{getElementById:()=>bubble},performance:{now:()=>now},signalLabels:new Map([['cheer',{tag:'加油'}]])}));
  vm.runInContext(code.slice(code.indexOf('const resultLabels'),code.indexOf('function tickTouchResult')),sandbox);
  return {bubble, phoneSpeech, at(ms) {now=ms;},
    phone(kind='pair-ready') {phoneSpeech.hidden=false;phoneSpeech.dataset.kind=kind;context.speechUntil=now+4200;},
    expiry:()=>vm.runInContext('resultUntil',sandbox), show:vm.runInContext('showTouchResult',sandbox)};

}
test('every known result has an honest compact desk bubble, and only confirmed outcomes claim delivery',()=>{
  const {bubble,show}=ui();
  const labels=['sending','received','forwarded','unconfirmed','peer-upgrade','busy','paused','test-used',
    'local-offline','peer-offline','not-rendered','limit','unpaired'];
  const lines=new Set();
  for(const status of labels){
    show({status});
    assert.equal(bubble.dataset.kind,status);
    assert.equal(bubble.hidden,false,status);
    assert.ok(bubble.textContent.length<=32,status);
    assert.doesNotMatch(bubble.textContent,/版本|转发|中继/);
    assert.equal(bubble.textContent.includes('这次没扣次数'),['peer-offline','not-rendered'].includes(status));
    if(status!=='received') assert.doesNotMatch(bubble.textContent,/TA 已收到|成功啦/);
    lines.add(bubble.textContent);
  }
  assert.equal(lines.size,labels.length,'forwarded is distinct from timeout or failure');
  show({status:'toString'});
  assert.equal(bubble.hidden,true);
  assert.equal(bubble.textContent,'');
});
test('slow progress stays visible, then the same bubble gains terminal timing and updates signal or free-test wording',()=>{
  const {bubble,show,at,expiry}=ui();
  show({status:'sending'});
  assert.equal(expiry(),8100);
  at(8000);
  show({status:'unconfirmed',signal:'cheer'});
  assert.equal(expiry(),11000);
  assert.match(bubble.textContent,/还没确认/);
  show({status:'received',signal:'cheer'});
  assert.equal(bubble.textContent,'TA 已收到「加油」');
  show({status:'received',test:true});
  assert.match(bubble.textContent,/成功啦！这次没扣次数。/);
});

test('actual trial progress replaces only its related pairing prompt, then confirms both facts with fresh reading time',()=>{
  const {bubble,phoneSpeech,phone,show,at,expiry}=ui();
  phone();
  at(40);
  show({status:'sending',test:true});
  assert.equal(phoneSpeech.hidden,true);
  assert.match(bubble.textContent,/找到 TA 啦！小猫正在带话/);
  at(7000);
  show({status:'received',test:true});
  assert.match(bubble.textContent,/^找到 TA 啦！试着贴贴，成功啦！这次没扣次数。$/);
  assert.ok(expiry()>=10000);
  show({status:'received',signal:'cheer'});
  assert.equal(bubble.textContent,'TA 已收到「加油」');
});
test('unrelated signal or invite message remains independent; paired-but-failed trial stays honest',()=>{
  const {bubble,phoneSpeech,phone,show}=ui();
  phone();
  show({status:'received',signal:'cheer'});
  assert.equal(phoneSpeech.hidden,false);
  assert.equal(bubble.textContent,'TA 已收到「加油」');
  show({status:'peer-offline',test:true});
  assert.equal(phoneSpeech.hidden,true);
  assert.equal(bubble.textContent,'找到 TA 啦！TA 的小猫不在线，这次没扣次数。');
  phone('note');
  show({status:'received',test:true});
  assert.equal(phoneSpeech.hidden,false);
  assert.equal(bubble.textContent,'试着贴贴，成功啦！这次没扣次数。');
});
