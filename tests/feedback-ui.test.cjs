const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {join,resolve}=require('node:path');
const root=resolve(__dirname,'..');
const main=readFileSync(join(root,'main.js'),'utf8');
const html=readFileSync(join(root,'renderer/settings.html'),'utf8');
const preload=readFileSync(join(root,'preload.js'),'utf8');
const status = result => result.status;
function ipcFixture(reply) {
  const calls=[], handlers=new Map();
  const mainFrame={}, sender={mainFrame};
  const ctx=vm.createContext({console,__dirname:root,AbortSignal,
    fetch:async (...args)=>{calls.push(args);return reply(...args)},
    require(name){
      if(name==='electron')return {app:{requestSingleInstanceLock:()=>true,whenReady:()=>({then(){}}),on(){}},
        ipcMain:{on(){},handle(k,f){handlers.set(k,f)}}};
      if(name==='electron-updater')return {autoUpdater:{}};
      return require(name);
    },
    settingsFrame:sender,
  });
  vm.runInContext(main,ctx);
  vm.runInContext('settingsWin={isDestroyed:()=>false,webContents:settingsFrame}',ctx);
  const send=handlers.get('feedback-submit');
  return {calls,send:(txt,ev={sender,senderFrame:mainFrame})=>send(ev,txt),sender,mainFrame};
}
test('feedback IPC accepts settings main frame only, trims validates and sends exactly text+random request id',async()=>{
  const f=ipcFixture(async(_url,req)=>({ok:true,status:201,json:async()=>({accepted:true,requestId:JSON.parse(req.body).requestId})}));
  await assert.rejects(f.send('hello',{sender:f.sender,senderFrame:{}}),/设置窗口/);
  await assert.rejects(f.send('hello',{sender:{},senderFrame:{}}),/设置窗口/);
  assert.equal(status(await f.send('  ')),'invalid');
  assert.equal(status(await f.send('x'.repeat(501))),'invalid');
  assert.equal(status(await f.send({text:'hidden'})),'invalid');
  assert.equal(f.calls.length,0);
  assert.equal(status(await f.send('  希望增加小猫动作  ')),'received');
  const [[url,req]]=f.calls;
  assert.equal(url,'https://aria-feedback.xiexy2hi.workers.dev/v1/feedback');
  assert.equal(req.redirect,'error'); assert.equal(req.credentials,'omit');assert.equal(req.referrerPolicy,'no-referrer');
  const body=JSON.parse(req.body);
  assert.deepEqual(Object.keys(body).sort(),['requestId','text']);
  assert.equal(body.text,'希望增加小猫动作');assert.match(body.requestId,/^[a-f0-9]{32}$/);
  assert.equal(status(await f.send('另一条建议')),'slow-down');
  assert.equal(f.calls.length,1);
});
test('lost or invalid receipt retains id for unchanged retry; edited text gets a fresh id',async()=>{
  let n=0;
  const f=ipcFixture(async(_url,req)=>{
    n++;
    if(n===1)throw Error('network down');
    if(n===2)return {ok:true,status:201,json:async()=>({accepted:true,requestId:'wrong'})};
    if(n===3)return {ok:false,status:429,json:async()=>({})};
    return {ok:true,status:200,json:async()=>({accepted:true,requestId:JSON.parse(req.body).requestId})};
  });
  assert.equal(status(await f.send('建议一')),'unconfirmed');
  assert.equal(status(await f.send('建议一')),'unconfirmed');
  assert.equal(status(await f.send('建议二')),'limited');
  assert.equal(status(await f.send('建议二')),'received');
  const id=f.calls.map(([,r])=>JSON.parse(r.body).requestId);
  assert.equal(id[0],id[1]); assert.notEqual(id[1],id[2]);assert.equal(id[2],id[3]);
});
test('feedback rejects overlapping sends and ignores arbitrary caller endpoint',async()=>{
  let finish;
  const f=ipcFixture(()=>new Promise(r=>{finish=r}));
  const pending=f.send('first');
  assert.equal(status(await f.send('second')),'busy');
  finish({ok:false,status:503,json:async()=>({})});
  assert.equal(status(await pending),'unconfirmed');
  assert.equal(f.calls.length,1);
});
test('collapsed native form is discoverable after advanced settings; draft clears only on server receipt',async()=>{
  assert.match(html,/<details id="feedbackPanel">\s*<summary>给 Aria 留个建议/);
  assert.ok(html.indexOf('id="feedbackPanel"')>html.indexOf('id="moreSettings"'));
  assert.match(html,/maxlength="500"/);
  assert.match(html,/不会附带配对或设备信息/);
  assert.match(preload,/submitFeedback: \(text\) => ipcRenderer.invoke\('feedback-submit', text\)/);
  const nodes=new Map();
  const $=id=>{
    if(!nodes.has(id))nodes.set(id,{value:'',dataset:{},listeners:{},addEventListener(k,fn){this.listeners[k]=fn}});
    return nodes.get(id);
  };
  let reply='unconfirmed';
  const start=html.indexOf('  // Suggestions are independent');
  const end=html.indexOf("  $('#createInvite').addEventListener",start);
  assert.ok(start>=0&&end>start);
  vm.runInNewContext(html.slice(start,end),{$,window:{pet:{submitFeedback:async()=>({status:reply})}}});
  const input=$('#feedbackText'),send=$('#feedbackSend'),form=$('#feedbackForm'),feedbackStatus=$('#feedbackStatus');
  assert.equal(send.disabled,true);
  input.value='我希望小猫能打哈欠';input.listeners.input();
  assert.equal(send.disabled,false);
  await form.listeners.submit({preventDefault(){}});
  assert.equal(input.value,'我希望小猫能打哈欠');
  assert.match(feedbackStatus.textContent,/还没确认收到/);
  reply='received';
  await form.listeners.submit({preventDefault(){}});
  assert.equal(input.value,'');assert.match(feedbackStatus.textContent,/建议已送达/);assert.equal(send.disabled,true);
});
