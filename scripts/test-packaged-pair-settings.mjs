import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';

const port = process.env.CDP_PORT || 9241;
let target;
for (let i=0;i<50&&!target;i++) {
  try {
    target=(await (await fetch('http://127.0.0.1:'+port+'/json')).json())
      .find(p=>p.type==='page'&&p.url.endsWith('/renderer/settings.html'));
  } catch {}
  if(!target) await wait(350);
}
assert.ok(target,'settings window not available');
const s=new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve,reject)=>{
  s.addEventListener('open',resolve,{once:true});s.addEventListener('error',reject,{once:true});
});
try {
  const r=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('settings query timed out')),5000);
    s.addEventListener('message',e=>{
      const v=JSON.parse(e.data);
      if(v.id!==1)return;
      clearTimeout(timer);
      if(v.error||v.result.exceptionDetails) reject(new Error(JSON.stringify(v.error||v.result.exceptionDetails)));
      else resolve(v.result.result.value);
    });
    s.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{returnByValue:true,expression:`(() => {
      const q = id=>document.getElementById(id);
      const visible = id=>q(id).getBoundingClientRect().height>0 && !q(id).closest('[hidden],details:not([open])');
      const baseline=visible('invitePanel')&&!visible('joinPanel')&&q('chooseInvite').textContent==='我要邀请'&&q('chooseJoin').textContent==='接受邀请'&&visible('publicFreeCode')&&visible('licenseCode')&&visible('redeemCode')&&q('licenseCode').value===''&&!visible('manualInvite');
      q('chooseJoin').click();
      const join=visible('joinPanel')&&!visible('invitePanel')&&document.activeElement===q('inviteIn');
      q('chooseInvite').click();
      const invite=visible('invitePanel')&&!visible('joinPanel')&&q('createInvite').textContent==='生成并复制配对码';
      state.relay={paired:true,pairState:'pending',inviteText:'test-only',inviteExpiresAt:Date.now()+60000};
      render();q('showInvite').click();
      if(!visible('manualInvite')||q('unlinkCuddle').textContent!=='取消邀请')return false;
      q('showInvite').click();
      if(visible('manualInvite'))return false;
      // Fixture only: the relay transition is separately exercised against actual Worker handlers.
      state={...state,relay:{paired:true,pairState:'paired',status:'connected',peerOnline:true,
        entitlementKnown:true,trialUsed:2,trialLimit:10,trialRemaining:8,unlocked:false}};
      render();
      q('unlinkCuddle').click();
      const prompt=visible('confirmUnlink')&&q('confirmUnlink').textContent==='确认解除配对';
      q('keepPair').click();
      const paired=prompt&&!visible('confirmUnlink')&&visible('pairRoster')&&!visible('pairActions')&&!q('testCuddle').disabled
        && q('pairAllowance').textContent.includes('还可贴贴 8 次')
        && !visible('relayUrl') && visible('redeemCode') && !visible('testCuddle') && visible('unlinkCuddle') && !visible('syncCuddles');
      q('moreSettings').open=true; q('pairManagement').open=true;
      const unlock=visible('licenseCode')&&!visible('relayUrl')&&visible('testCuddle');
      state.relay={...state.relay,peerOnline:false}; render();
      const offline=q('testCuddle').disabled;
      return {baseline,join,invite,paired,unlock,offline};
    })()`}}));
  });
  assert.deepEqual(r,{baseline:true,join:true,invite:true,paired:true,unlock:true,offline:true});
  console.log(JSON.stringify(r));
} finally {s.close();}
