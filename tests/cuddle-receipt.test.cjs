const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const root=join(__dirname,'..');
const source=readFileSync(join(root,'cloudflare','worker.mjs'),'utf8')
  .replace("import { DurableObject } from 'cloudflare:workers';","class DurableObject {}");
const worker=import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));

async function scenario({ senderReceipts = true, senderSignals = true, senderDisplay = false } = {}) {
  const {PairHub}=await worker;
  const data=new Map(), sockets=[];
  const ctx={
    storage:{get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),delete:async k=>data.delete(k)},
    getWebSockets:pair=>sockets.filter(s=>s.info.pairId===pair&&!s.closed),
    blockConcurrencyWhile:f=>f(),
  };
  let hub=new PairHub(ctx,{});
  const http=(op,body)=>hub.fetch(new Request('https://relay.example/v1/pair/'+op,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
  const fresh=await (await http('create',{installationId:'a'.repeat(32)})).json();
  const renew=await (await http('refresh',{pairId:fresh.pairId,deviceToken:fresh.deviceToken})).json();
  assert.equal((await http('join',{inviteCode:fresh.inviteCode,installationId:'b'.repeat(32)})).status,410);
  const joinResponse=await http('join',{inviteCode:renew.inviteCode,installationId:'b'.repeat(32)});
  assert.equal(joinResponse.status,200);
  const joined=await joinResponse.json();
  const make=(token, modern, signals=false, displayReceipts=false)=> {
    const s={info:{pairId:fresh.pairId},messages:[],deserializeAttachment(){return structuredClone(this.info)},serializeAttachment(x){this.info=structuredClone(x)},send(x){this.messages.push(JSON.parse(x))},close(){this.closed=true}};
    s.sendToHub=(v)=>hub.webSocketMessage(s,JSON.stringify(v));
    s.last=(type)=>s.messages.filter(m=>m.type===type).at(-1);
    s.open=()=>s.sendToHub({type:'auth',token,receipts:modern,signals,displayReceipts});
    sockets.push(s);return s;
  };
  const count=async()=> (await hub.getEntitlement(await ctx.storage.get('pair:'+fresh.pairId))).used;
  const a=make(fresh.deviceToken,senderReceipts,senderSignals,senderDisplay);
  await a.open();
  return {a,
    makePeer:(modern,signals,display)=>make(joined.deviceToken,modern,signals,display),
    makeSender:()=>make(fresh.deviceToken,senderReceipts,senderSignals,senderDisplay),
    count,
    row:async()=>ctx.storage.get('entitlement:'+(await ctx.storage.get('pair:'+fresh.pairId)).entitlementId),
    restart:()=>{hub=new PairHub(ctx,{})},
    expire:()=>{for (const row of data.values()) for (const hold of row?.pendingDisplays || []) hold.expires = 0},
  };
}

test('real Worker handlers: regenerated invite, recipient confirms, and one free test each direction',async()=>{
  const {a,makePeer,count}=await scenario();
  await a.sendToHub({type:'cuddle-test',id:'test-offline'});
  assert.equal(a.last('cuddle-result').status,'peer-offline');
  assert.equal(await count(),0);
  const b=makePeer(true);await b.open();assert.equal(a.last('peer-status').online,true);
  await a.sendToHub({type:'cuddle-test',id:'test-A'});
  const first=b.last('cuddle');assert.equal(first.test,true);
  assert.equal(a.last('cuddle-result').id,'test-offline');
  await b.sendToHub({type:'cuddle-rendered',id:'wrong'});
  assert.equal(a.last('cuddle-result').id,'test-offline');
  await b.sendToHub({type:'cuddle-rendered',id:first.id});
  assert.deepEqual(a.last('cuddle-result'),{type:'cuddle-result',id:'test-A',status:'received',test:true});
  assert.equal(await count(),0);
  await b.sendToHub({type:'cuddle-test',id:'test-B'});
  await a.sendToHub({type:'cuddle-rendered',id:a.last('cuddle').id});
  assert.equal(b.last('cuddle-result').id,'test-B');
  assert.equal(await count(),0);
  a.info.lastSentAt=0;
  await a.sendToHub({type:'cuddle-test',id:'repeat'});
  assert.equal(a.last('cuddle-result').status,'test-used');
  assert.equal(await count(),0);
  await a.sendToHub({type:'cuddle',id:'normal'});
  await b.sendToHub({type:'cuddle-rendered',id:b.last('cuddle').id});
  assert.equal(a.last('cuddle-result').status,'received');
  assert.equal(await count(),1);
  b.close();a.info.lastSentAt=0;
  await a.sendToHub({type:'cuddle',id:'offline'});
  assert.equal(a.last('cuddle-result').status,'peer-offline');
  assert.equal(await count(),1);
});

test('legacy peer continues to receive normal touches but cannot falsely acknowledge or use the free test',async()=>{
  const {a,makePeer,count}=await scenario();
  const b=makePeer(false);await b.open();
  await a.sendToHub({type:'cuddle-test',id:'legacy-test'});
  assert.equal(a.last('cuddle-result').status,'peer-upgrade');
  assert.equal(b.last('cuddle'),undefined);
  await a.sendToHub({type:'cuddle',id:'legacy-normal'});
  assert.equal(a.last('cuddle-result').status,'forwarded');
  assert.equal(b.last('cuddle').type,'cuddle');
  assert.equal(await count(),1);
});

test('pair settings retain their entry points and test requests accept verified windows only',()=>{
  const s=readFileSync(join(root,'renderer','settings.html'),'utf8');
  assert.match(s,/id="chooseInvite"[^>]*>我要邀请/);
  assert.match(s,/id="chooseJoin"[^>]*>接受邀请/);
  assert.match(s,/id="testCuddle">免费试贴一次/);
  assert.match(s,/aria-label="完整邀请，请完整复制"/);
  assert.match(readFileSync(join(root,'main.js'),'utf8'),/ipcMain.on\('send-test-cuddle', \(event\) => \{\s*if \(isSettingsSender\(event\) \|\| isDesktopPetSender\(event\)\) trySendCuddle\(true\)/);
});

test('each authenticated signal arrives with its own type and uses one regular count; free test stays separate',async()=>{
  const {a,makePeer,count}=await scenario();
  await a.sendToHub({type:'cuddle-signal',id:'offline-signal',signal:'miss-you'});
  assert.equal(a.last('cuddle-result').status,'peer-offline');
  assert.equal(await count(),0);
  const b=makePeer(true,true);await b.open();
  assert.equal(b.last('cuddle'),undefined); // Never queue for a later connection.
  await a.sendToHub({type:'cuddle-signal',id:'invalid',signal:'unexpected'});
  assert.equal(await count(),0);
  assert.equal(b.last('cuddle'),undefined);
  let total=0;
  for(const signal of ['miss-you','cheer','goodnight']){
    a.info.lastSentAt=0;
    const sent = a.last('cuddle-result');
    await a.sendToHub({type:'cuddle-signal',id:'send-'+signal,signal});
    const delivery=b.last('cuddle');
    assert.equal(delivery.signal,signal);
    assert.equal(delivery.test,false);
    assert.deepEqual(a.last('cuddle-result'),sent); // no success before render
    await b.sendToHub({type:'cuddle-rendered',id:delivery.id});
    assert.deepEqual(a.last('cuddle-result'),{type:'cuddle-result',id:'send-'+signal,status:'received',test:false});
    assert.equal(await count(),++total);
  }
  a.info.lastSentAt=0;
  await a.sendToHub({type:'cuddle-test',id:'test-not-signal',signal:'goodnight'});
  assert.equal(b.last('cuddle').signal,undefined);
  assert.equal(b.last('cuddle').test,true);
  await b.sendToHub({type:'cuddle-rendered',id:b.last('cuddle').id});
  assert.equal(await count(),3);
});

test('pair-feedback client without signals still receives normal touches but is not billed for an unsupported signal',async()=>{
  const {a,makePeer,count}=await scenario();
  const b=makePeer(true);await b.open();
  await a.sendToHub({type:'cuddle-signal',id:'unsupported',signal:'cheer'});
  assert.equal(b.last('cuddle'),undefined);
  assert.equal(a.last('cuddle-result').status,'peer-upgrade');
  assert.equal(await count(),0);
  await a.sendToHub({type:'cuddle',id:'legacy'});
  assert.equal(b.last('cuddle').signal,undefined);
  await b.sendToHub({type:'cuddle-rendered',id:b.last('cuddle').id});
  assert.equal(a.last('cuddle-result').status,'received');
  assert.equal(await count(),1);
});

test('receipts and signals stay within the existing shared server allowance',async()=>{
  const {a,makePeer,count}=await scenario();
  const b=makePeer(true,true);await b.open();
  for(let i=0;i<10;i++){
    a.info.lastSentAt=0;
    await a.sendToHub({type:'cuddle-signal',id:'send-'+i,signal:'cheer'});
    await b.sendToHub({type:'cuddle-rendered',id:b.last('cuddle').id});
    assert.equal(a.last('cuddle-result').status,'received');
  }
  a.info.lastSentAt=0;
  const previous=b.last('cuddle');
  await a.sendToHub({type:'cuddle-signal',id:'over-limit',signal:'goodnight'});
  assert.equal(a.last('cuddle-result').status,'limit');
  assert.equal(await count(),10);
  assert.deepEqual(b.last('cuddle'),previous);
});

test('a hidden or failed v2 receiver releases ordinary and test reservations without charging', async()=>{
  const {a,makePeer,count,row}=await scenario({senderDisplay:true});
  const b=makePeer(true,true,true); await b.open();
  await a.sendToHub({type:'cuddle-signal',id:'no-display',signal:'cheer'});
  assert.equal(b.last('cuddle').signal,'cheer');
  assert.equal(await count(),0);
  assert.equal((await row()).pendingDisplays.length,1);
  await b.sendToHub({type:'cuddle-not-rendered',id:b.last('cuddle').id});
  assert.deepEqual(a.last('cuddle-result'),{type:'cuddle-result',id:'no-display',status:'not-rendered',test:false});
  assert.equal(await count(),0);
  assert.equal((await row()).pendingDisplays.length,0);
  a.info.lastSentAt=0;
  await a.sendToHub({type:'cuddle-test',id:'hidden-test'});
  await b.sendToHub({type:'cuddle-not-rendered',id:b.last('cuddle').id});
  assert.equal(a.last('cuddle-result').status,'not-rendered');
  a.info.lastSentAt=0;
  await a.sendToHub({type:'cuddle-test',id:'visible-test'});
  await b.sendToHub({type:'cuddle-rendered',id:b.last('cuddle').id});
  assert.equal(a.last('cuddle-result').status,'received');
  a.info.lastSentAt=0;
  await a.sendToHub({type:'cuddle-test',id:'spent-test'});
  assert.equal(a.last('cuddle-result').status,'test-used');
  assert.equal(await count(),0);
});

test('wrong-client, duplicate, post-restart, and post-timeout acknowledgments cannot double-charge', async()=>{
  const {a,makePeer,count,row,restart,expire}=await scenario({senderDisplay:true});
  const other=makePeer(true,true,true); await other.open();
  const duplicate=makePeer(true,true,true); await duplicate.open();
  await a.sendToHub({type:'cuddle',id:'visible'});
  const delivered=other.last('cuddle');
  assert.ok(delivered);
  await duplicate.sendToHub({type:'cuddle-rendered',id:delivered.id});
  assert.equal(await count(),0);
  assert.equal((await row()).pendingDisplays.length,1);
  restart();
  await other.sendToHub({type:'cuddle-rendered',id:delivered.id});
  assert.equal(await count(),1);
  await other.sendToHub({type:'cuddle-rendered',id:delivered.id});
  assert.equal(await count(),1);
  assert.equal(a.messages.filter(message=>message.type==='cuddle-result'&&message.id==='visible').length,1);
  a.info.lastSentAt=0;
  await a.sendToHub({type:'cuddle',id:'expired'});
  const expired=other.last('cuddle');
  expire(); restart();
  await other.sendToHub({type:'cuddle-rendered',id:expired.id});
  assert.equal(await count(),1);
  assert.ok(!a.messages.find(message=>message.type==='cuddle-result'&&message.id==='expired'));
});

test('opposite directions share the last available slot and legacy sender cannot evade settlement by reconnecting', async()=>{
  const {a,makePeer,makeSender,count,row,restart}=await scenario({senderReceipts:false,senderSignals:false});
  const b=makePeer(true,true,true); await b.open();
  for(let i=0;i<9;i++){
    a.info.lastSentAt=0;
    await a.sendToHub({type:'cuddle',id:'warmup-'+i});
    await b.sendToHub({type:'cuddle-rendered',id:b.last('cuddle').id});
  }
  assert.equal(await count(),9);
  a.info.lastSentAt=0;
  await a.sendToHub({type:'cuddle',id:'last-slot'});
  const last=b.last('cuddle');
  assert.equal(await count(),9);
  await b.sendToHub({type:'cuddle',id:'parallel-slot'});
  assert.equal(b.last('cuddle-result').status,'busy');
  assert.equal((await row()).pendingDisplays.length,1);
  a.close();
  const reconnect=makeSender();await reconnect.open();
  await reconnect.sendToHub({type:'cuddle',id:'reconnect-slot'});
  assert.equal(b.last('cuddle').id,last.id);
  restart();
  await b.sendToHub({type:'cuddle-rendered',id:last.id});
  assert.equal(await count(),10);
  assert.equal((await row()).pendingDisplays.length,0);
});

test('new sender can still forward ordinary touch to legacy peer without claiming display', async()=>{
  const {a,makePeer,count}=await scenario({senderDisplay:true});
  const b=makePeer(true,true,false);await b.open();
  await a.sendToHub({type:'cuddle-test',id:'legacy-test'});
  assert.equal(a.last('cuddle-result').status,'peer-upgrade');
  assert.equal(await count(),0);
  await a.sendToHub({type:'cuddle',id:'legacy-normal'});
  assert.equal(b.last('cuddle').type,'cuddle');
  assert.equal(a.last('cuddle-result').status,'forwarded');
  await b.sendToHub({type:'cuddle-rendered',id:b.last('cuddle').id});
  assert.equal(a.last('cuddle-result').status,'forwarded');
  assert.equal(await count(),1);
});
