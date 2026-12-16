import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
const randomId=()=>randomBytes(16).toString('hex');
const mode=process.env.ARIA_TEST_MODE || 'local';
let mf, base;
if(mode==='local'){
 const {Miniflare,convertV4MiniflareOptions}=await import('miniflare');
 mf=new Miniflare(convertV4MiniflareOptions({name:'aria-qa',modules:true,scriptPath:'cloudflare/worker.mjs',compatibilityDate:'2026-12-08',durableObjects:{PAIR_HUB:{className:'PairHub',useSQLite:true}},host:'127.0.0.1',port:0,cf:false,logRequests:false,resourcePersistencePath:'/tmp/aria-040-mf-persist',resourceTmpPath:'/tmp/aria-040-mf-temp'}));
 base=(await mf.ready).origin;
}else base='https://aria-cuddle-relay.xiexy2hi.workers.dev';
async function wait(fn,label, timeout=14000){ const until=Date.now()+timeout; do{const r=fn();if(r)return r;await sleep(40)}while(Date.now()<until);throw Error(label);}
async function post(path,body){const r=await fetch(base+'/v1/pair/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(22000)});return {status:r.status, ...(await r.json())};}
const sockets=[];
function connect({pairId,deviceToken},modern){
 const sock=new WebSocket(base.replace(/^http/,'ws')+'/v1/ws?pair='+pairId);
 sockets.push(sock);const messages=[];
 const send=o=>sock.send(JSON.stringify(o));
 sock.onopen=()=>send({type:'auth',token:deviceToken,...(modern?{receipts:true,signals:true}:{})});
 sock.onmessage=e=>messages.push(JSON.parse(e.data));
 return {sock,send,messages,ready:()=>messages.find(x=>x.type==='ready'),last:t=>messages.findLast(x=>x.type===t),events:()=>messages.filter(x=>x.type==='cuddle'),res:id=>messages.find(x=>x.type==='cuddle-result'&&x.id===id)};
}
const installA=randomId(),installB=randomId();
let a;
try{
 const health=await fetch(base+'/health',{signal:AbortSignal.timeout(22000)});assert.ok(health.ok);assert.equal((await health.json()).ok,true);
 if(mode==='local') assert.equal((await post('create',{})).status,426);
 a=await post('create',{installationId:installA});assert.equal(a.status,200);
 const b=await post('join',{installationId:installB,inviteCode:a.inviteCode});assert.equal(b.status,200);assert.equal(a.pairId,b.pairId);
 const legacy=connect(a,false),modern=connect(b,mode!=='baseline');
 await wait(()=>legacy.ready()&&modern.ready()&&modern.last('peer-status')?.online,'mixed sockets not online');
 assert.equal(legacy.ready().remaining,10);
 modern.send({type:'cuddle',...(mode!=='baseline'?{id:'mixed-new-to-old'}:{})});
 await wait(()=>legacy.events().length===1,'modern to old event missing');
 if(mode!=='baseline') assert.equal((await wait(()=>modern.res('mixed-new-to-old'),'legacy forwarding result missing')).status,'forwarded');
 assert.equal((await wait(()=>modern.last('entitlement'),'no usage after ordinary relay')).used,1);
 legacy.send({type:'cuddle'});await wait(()=>modern.events().length===1,'old to modern event missing');await wait(()=>modern.last('entitlement')?.used===2,'mixed pair old client bypassed quota');
 if(mode!=='baseline'){
   await sleep(1050);
   modern.send({type:'cuddle-signal',id:'mixed-secret',signal:'miss-you'});
   assert.equal((await wait(()=>modern.res('mixed-secret'),'legacy capability result missing')).status,'peer-upgrade');
   modern.send({type:'cuddle-test',id:'mixed-free'});
   assert.equal((await wait(()=>modern.res('mixed-free'),'legacy free capability result missing')).status,'peer-upgrade');
   assert.equal(legacy.events().length,1); assert.equal(modern.last('entitlement').used,2);
   legacy.sock.close();
   await wait(()=>modern.last('peer-status')?.online===false,'legacy socket did not go offline');
   modern.send({type:'cuddle',id:'offline'});
   assert.equal((await wait(()=>modern.res('offline'),'offline status not returned')).status,'peer-offline');
   assert.equal(modern.last('entitlement').used,2);
   const modernA=connect(a,true);
   await wait(()=>modernA.ready()&&modern.last('peer-status')?.online,'updated mixed pair could not reconnect');
   assert.equal(modernA.ready().used,2);
   modern.send({type:'cuddle-test',id:'free1'});
   const incoming=await wait(()=>modernA.events()[0],'test event missing');assert.equal(incoming.test,true);
   modernA.send({type:'cuddle-rendered',id:incoming.id});
   assert.equal((await wait(()=>modern.res('free1'),'real test receipt missing')).status,'received');
   assert.equal(modern.last('entitlement').used,2);
   await sleep(1050);
   modern.send({type:'cuddle-test',id:'free2'});assert.equal((await wait(()=>modern.res('free2'),'free repeat not accounted')).status,'test-used');
   modern.send({type:'cuddle-signal',id:'signal',signal:'goodnight'});
   const goodnight=await wait(()=>modernA.events()[1],'signal event missing');assert.equal(goodnight.signal,'goodnight');
   modernA.send({type:'cuddle-rendered',id:goodnight.id});
   assert.equal((await wait(()=>modern.res('signal'),'signal render receipt missing')).status,'received');
   await wait(()=>modern.last('entitlement')?.used===3,'signal not accounted');
   if(mode==='local'){
      modernA.sock.close();await wait(()=>modern.last('peer-status')?.online===false,'modern offline transition missing');
      const classic=connect(a,false);await wait(()=>classic.ready()&&modern.last('peer-status')?.online,'old client reconnect failed');assert.equal(classic.ready().used,3);
      for(let used=4;used<=10;used++){
        if(used>4)await sleep(1030);
        classic.send({type:'cuddle'});await wait(()=>classic.last('entitlement')?.used===used,'old protocol did not enforce quota usage '+used);
      }
      const before=modern.events().length;
      await sleep(1030);classic.send({type:'cuddle'});await wait(()=>classic.last('trial-exhausted')?.remaining===0,'old protocol did not get exhaustion');assert.equal(modern.events().length,before);
   }
 }
 console.log(JSON.stringify({mode,passed:true,mixedBothDirections:true,legacyQuotaKept:true,modernReceiptAndSignals:mode!=='baseline',exhaustionChecked:mode==='local'}));
}finally{for(const s of sockets)s.close();if(a?.deviceToken) {const revoked=await post('revoke',{pairId:a.pairId,deviceToken:a.deviceToken});assert.equal(revoked.ok,true);}if(mf)await mf.dispose();}
