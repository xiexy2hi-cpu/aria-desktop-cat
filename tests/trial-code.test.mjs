import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';

const workerSource=readFileSync(new URL('../cloudflare/worker.mjs',import.meta.url),'utf8');
const {PairHub}=await import('data:text/javascript;base64,'+Buffer.from(workerSource.replace("import { DurableObject } from 'cloudflare:workers';","class DurableObject {}")).toString('base64'));
const hash=s=>createHash('sha256').update(s).digest('hex');
const newFixture='qa7code', previousFixture='qaoldcode';
function harness(secret,unlocked=false) {
  const pairId='a'.repeat(32), token='fixture-a', entitlementId='b'.repeat(64);
  const record={pairId,tokenHashes:[hash(token),hash('fixture-b')],entitlementId};
  const row={used:3,unlocked,updatedAt:1};
  const map=new Map([['pair:'+pairId,record],['entitlement:'+entitlementId,row]]);
  const storage={get:async k=>structuredClone(map.get(k)),put:async(k,v)=>map.set(k,structuredClone(v))};
  const hub=new PairHub({storage,getWebSockets:()=>[],blockConcurrencyWhile:async fn=>fn()},{TRIAL_UNLOCK_CODE:secret});
  const redeem=(code,deviceToken=token)=>hub.fetch(new Request('https://qa.invalid/v1/license/redeem',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({pairId,deviceToken,code})}));
  return {hub,map,redeem,entitlement:()=>map.get('entitlement:'+entitlementId)};
}
test('private seven-character code unlocks with existing usage retained; prior code and missing config fail closed',async()=>{
  for(const secret of [undefined,'',newFixture]) {
    const h=harness(secret);
    assert.equal((await h.redeem(previousFixture)).status,400);
    assert.equal(h.entitlement().unlocked,false);
    assert.equal((await h.redeem(newFixture,'invalid-device')).status,403);
    const r=await h.redeem(newFixture);
    assert.equal(r.status,secret?200:400);
    assert.equal(h.entitlement().unlocked,!!secret);
    assert.equal(h.entitlement().used,3);
  }
});
test('rotation leaves permanent entitlement untouched, rejects obsolete code, and preserves one-time redemption',async()=>{
  const h=harness(newFixture,true);
  assert.equal((await h.redeem(previousFixture)).status,400);
  assert.equal(h.entitlement().unlocked,true);
  assert.equal(h.entitlement().used,3);
  assert.equal((await h.redeem(newFixture)).status,200);
  const f=harness(newFixture);
  const oneTime='qa-onetime-fixture';
  f.map.set('license:'+hash(oneTime),{createdAt:1,redeemedAt:null});
  assert.equal((await f.redeem(oneTime)).status,200);
  assert.ok(f.map.get('license:'+hash(oneTime)).redeemedAt);
});
test('client accepts seven characters, server uses only an injected secret; no credential default in code',()=>{
  assert.match(workerSource,/this\.env\.TRIAL_UNLOCK_CODE\s*\|\|\s*''/);
  assert.doesNotMatch(workerSource,/PUBLIC_UNLOCK_CODE/);
  const main=readFileSync(new URL('../main.js',import.meta.url),'utf8');
  assert.match(main,/if \(code\.length < 7 \|\| code\.length > 128\)/);
});
