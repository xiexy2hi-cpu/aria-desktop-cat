const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const code = readFileSync(join(__dirname,'../renderer/app.js'),'utf8');
function ui() {
  const bubble = {hidden:true,textContent:'',dataset:{}};
  const sandbox = vm.createContext({document:{getElementById:()=>bubble},performance:{now:()=>0},signalLabels:new Map([['cheer',{tag:'加油'}]])});
  vm.runInContext(code.slice(code.indexOf('const resultLabels'),code.indexOf('function tickTouchResult')),sandbox);
  return {bubble,show:vm.runInContext('showTouchResult',sandbox)};
}
test('technical desktop states are silent and clear stale received text',()=>{
  const {bubble,show}=ui();
  for(const status of ['sending','forwarded','peer-upgrade','unconfirmed','busy','test-used','paused','toString']){
    show({status:'received'});
    assert.equal(bubble.textContent,'TA 已收到');
    show({status});
    assert.equal(bubble.hidden,true,status);
    assert.equal(bubble.textContent,'');
    assert.equal(bubble.dataset.kind,undefined);
  }
});
test('deliberate signal or test with legacy/uncertain delivery never claims success',()=>{
  const {bubble,show}=ui();
  for(const status of ['forwarded','unconfirmed']) for(const params of [{signal:'cheer'},{test:true}]){
    show({status,...params});
    assert.equal(bubble.hidden,false);
    assert.equal(bubble.textContent,'喵，还不知道 TA 有没有收到。');
    assert.doesNotMatch(bubble.textContent,/TA 已收到|版本|转发|成功/);
  }
  show({status:'received',signal:'cheer'});
  assert.equal(bubble.textContent,'TA 已收到「加油」');
  show({status:'received',test:true});
  assert.equal(bubble.textContent,'试着贴贴，成功啦');
});
