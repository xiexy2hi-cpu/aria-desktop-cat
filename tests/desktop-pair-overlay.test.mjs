import test from 'node:test';
import assert from 'node:assert/strict';
import { desktopInviteError, makeDesktopPairControls } from '../renderer/desktop-pair.mjs';

class Element {
  constructor(part) {
    this.hidden = part !== 'input' && part !== 'status';
    this.style = {};
    this.handlers = new Map();
    this.offsetWidth = part === 'form' ? 285 : 75;
    this.offsetHeight = part === 'form' ? 175 : 29;
    this.value = '';
  }
  setAttribute(name,value) { this[name]=value; }
  focus() { this.focused = true; }
  addEventListener(name,fn) { this.handlers.set(name,fn); }
  getBoundingClientRect() {
    const left=parseFloat(this.style.left)||0,top=parseFloat(this.style.top)||0;
    return {left,top,right:left+this.offsetWidth,bottom:top+this.offsetHeight,width:this.offsetWidth};
  }
  fire(type, props={}) { return this.handlers.get(type)?.({preventDefault(){},stopPropagation(){},...props}); }
}
function fixture(api) {
  let now=1_000;
  const parts=Object.fromEntries(['open','form','input','status','close','submit','test'].map(x=>[x,new Element(x)]));
  parts.close.hidden=false;
  const doc={body:{append(){}},createElement:()=>({querySelector:(s)=>parts[s.match(/="([^"]+)"/)[1]]})};
  const controls=makeDesktopPairControls({doc,api,now:()=>now});
  const tick=(catVisible=true)=>controls.update({catVisible,phoneBox:{left:300,top:450,width:40},catPoint:{x:250,y:460},width:640,height:480});
  return {parts,controls,tick,clock:()=>{now+=40_000;}};
}
test('display the join affordance, preserve full invite, require explicit submit and wait for a real test result',async()=>{
  const joins=[];let tests=0;
  const {parts:p,controls:c,tick}=fixture({async joinDesktopInvite(raw){joins.push(raw);return {paired:true};},sendTestCuddle(){tests++;}});
  c.setPairState({paired:false});
  tick();
  assert.equal(p.open.hidden,false);
  assert.equal(c.hit(320,425),true);
  p.open.fire('click');
  assert.equal(p.input.focused,true);
  assert.equal(p.form.hidden,false);
  tick();
  assert.equal(c.hit(320,290),true);
  p.input.value='Aria贴贴配对\nhttps://aria-cuddle-relay.xiexy2hi.workers.dev\nCCCCCC CCCCCC CCCCCC CCCCCC CC';
  assert.equal(joins.length,0);
  await p.form.fire('submit');
  tick();
  assert.equal(joins.length,1);
  assert.match(joins[0],/\nCCCCCC CCCCCC/);
  assert.equal(p.open.hidden,true);
  assert.equal(p.form.hidden,true);
  assert.equal(p.test.hidden,false);
  assert.equal(tests,0);
  p.test.fire('click');
  p.test.fire('click');
  c.onResult({test:true,status:'sending'});
  tick();
  assert.equal(tests,1);
  assert.equal(p.test.hidden,true);
  c.onResult({test:true,status:'peer-offline'});
  tick();
  assert.equal(p.test.hidden,false);
  p.test.fire('click');
  c.onResult({test:true,status:'received'});
  tick();
  assert.equal(tests,2);
  assert.equal(p.test.hidden,true);
});
test('escape cancels; an expired invite surfaces a precise error and never triggers a test',async()=>{
  let joins=0;
  const {parts:p,controls:c,tick}=fixture({async joinDesktopInvite(){joins++;throw new Error("Error invoking remote method 'desktop-join-pair-invite': Error: 邀请已过期");},sendTestCuddle(){assert.fail();}});
  c.setPairState({paired:false});
  tick();
  p.open.fire('click');
  p.form.fire('keydown',{key:'Escape'});
  assert.equal(p.form.hidden,true);
  assert.equal(p.open.focused,true);
  assert.equal(joins,0);
  p.open.fire('click');
  p.input.value='12345678901234567890123456';
  await p.form.fire('submit');
  assert.equal(joins,1);
  assert.equal(p.form.hidden,false);
  assert.equal(p.status.textContent,'这份邀请过期或用过啦，请 TA 再发一份。');
  assert.equal(p.submit.disabled,false);
  assert.equal(p.test.hidden,true);
});
test('existing pairs on launch never nag; new guides time out and stay hidden when the cat is hidden',()=>{
  const {parts:p,controls:c,tick,clock}=fixture({});
  c.setPairState({paired:true});
  tick();
  assert.equal(p.test.hidden,true);
  c.setPairState({paired:false});
  tick();
  assert.equal(p.open.hidden,false);
  c.setPairState({paired:true});
  tick(false);
  assert.equal(p.test.hidden,true);
  tick();
  assert.equal(p.test.hidden,false);
  clock();
  tick();
  assert.equal(p.test.hidden,true);
});

test('desk-side pairing errors are actionable without exposing network details', () => {
  assert.match(desktopInviteError(new Error('邀请使用了其他中继，请到设置中确认后再加入')), /到设置里确认/);
  assert.match(desktopInviteError(new Error('你已发出邀请。请让 TA 接受，或先在设置里取消自己的邀请')), /先让 TA 接住你的/);
  assert.equal(desktopInviteError(new Error('中继服务返回 HTTP 502 https://private.example/')), '还没接住这份邀请，等一下再试试。');
});
