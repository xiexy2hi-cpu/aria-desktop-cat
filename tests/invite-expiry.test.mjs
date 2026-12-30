import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const src=readFileSync(new URL('../cloudflare/worker.mjs',import.meta.url),'utf8').replace("import { DurableObject } from 'cloudflare:workers';","class DurableObject {}");
const {PairHub}=await import('data:text/javascript;base64,'+Buffer.from(src).toString('base64'));
const DAY=24*60*60*1000;
async function fixture(t){
  const data=new Map();
  const start=Date.UTC(2026,11,30,1,20);
  let now=start;
  t.mock.method(Date,'now',()=>now);
  const ctx={storage:{get:async k=>structuredClone(data.get(k)),put:async(k,v)=>data.set(k,structuredClone(v)),delete:async k=>data.delete(k)},getWebSockets:()=>[],blockConcurrencyWhile:f=>f()};
  let hub=new PairHub(ctx,{});
  const http=(op,body)=>hub.fetch(new Request('https://relay.example/v1/pair/'+op,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
  const create=async()=>{const r=await http('create',{installationId:'a'.repeat(32)});assert.equal(r.status,200);return r.json();};
  const refresh=async x=>{const r=await http('refresh',{pairId:x.pairId,deviceToken:x.deviceToken});assert.equal(r.status,200);return r.json();};
  const join=x=>http('join',{inviteCode:x.inviteCode,installationId:'b'.repeat(32)});
  return {start,data,create,refresh,join,advance:n=>{now=start+n},restart:()=>{hub=new PairHub(ctx,{})}};
}
test('new invitation lasts exactly 72 hours across restart and is single-use',async t=>{
  const f=await fixture(t);
  const x=await f.create();
  assert.equal(x.inviteExpiresAt,f.start+3*DAY);
  assert.equal(f.data.get('pair:'+x.pairId).inviteExpiresAt,x.inviteExpiresAt);
  assert.equal([...f.data.entries()].find(([k])=>k.startsWith('invite:'))[1].expiresAt,x.inviteExpiresAt);
  f.advance(3*DAY-1); f.restart();
  assert.equal((await f.join(x)).status,200);
  assert.equal((await f.join(x)).status,410);
});
test('new invitation is invalid at the exact expiry and afterwards',async t=>{
  const f=await fixture(t), x=await f.create();
  f.advance(3*DAY); f.restart();
  assert.equal((await f.join(x)).status,410);
  f.advance(3*DAY+1);
  assert.equal((await f.join(x)).status,410);
});
test('refresh invalidates previous code and starts fresh 72 hours; legacy deadlines are not extended',async t=>{
  const f=await fixture(t), old=await f.create(), legacy=await f.create();
  const legacyRecord=f.data.get('pair:'+legacy.pairId);
  legacyRecord.inviteExpiresAt=f.start+30*60*1000;
  f.data.get('invite:'+legacyRecord.inviteHash).expiresAt=legacyRecord.inviteExpiresAt;
  f.advance(DAY); f.restart();
  assert.equal((await f.join(legacy)).status,410);
  const x=await f.refresh(old);
  assert.equal(x.inviteExpiresAt,f.start+4*DAY);
  assert.notEqual(x.inviteCode,old.inviteCode);
  assert.equal((await f.join(old)).status,410);
  f.advance(4*DAY-1);
  assert.equal((await f.join(x)).status,200);
});
test('settings deadline includes accurate local date and time, including a new year',()=>{
  const html=readFileSync(new URL('../renderer/settings.html',import.meta.url),'utf8');
  const start=html.indexOf('  function formatInviteExpiry(');
  const end=html.indexOf('\n  }',start)+4;
  assert.ok(start>=0&&end>start);
  const format=vm.runInNewContext(html.slice(start,end)+'\nformatInviteExpiry');
  assert.equal(format(new Date(2026,11,31,9,5).getTime(),new Date(2026,11,30,9,5).getTime()),'12月31日 09:05');
  assert.equal(format(new Date(2027,0,2,9,5).getTime(),new Date(2026,11,30,9,5).getTime()),'2027年1月2日 09:05');
  assert.equal(format(0),'');
  assert.match(html,/const expiryLabel = formatInviteExpiry\(inviteExpiry\)/);
});
