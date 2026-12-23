import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../feedback-service/worker.mjs';
import {fixtureDb} from '../feedback-service/sqlite-fixture.mjs';
const token='test-only-not-a-production-token-0123456789';
function fixture(t) {
  const {sqlite,db}=fixtureDb();
  const env={FEEDBACK_DB:db,FEEDBACK_ADMIN_TOKEN:token};
  t.after(()=>sqlite.close());
  const post=async (text,id='a'.repeat(32))=>worker.fetch(new Request('https://test.invalid/v1/feedback',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text,requestId:id}),
  }),env);
  const admin=async (qs='',secret=token)=>worker.fetch(new Request('https://test.invalid/v1/admin/feedback'+qs,{
    headers:{authorization:'Bearer '+secret},
  }),env);
  return {sqlite,env,post,admin};
}
test('explicit anonymous feedback gets a real receipt and matching replay is deduplicated',async t=>{
  const {sqlite,post,admin}=fixture(t);
  const text='希望猫猫能在我学习时陪伴';
  const first=await post(text);
  assert.equal(first.status,201);
  assert.deepEqual(await first.json(),{accepted:true,requestId:'a'.repeat(32)});
  assert.equal((await post(text)).status,200);
  assert.equal((await post('修改内容但复用ID')).status,409);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM feedback').get().n,1);
  const page=await admin();
  assert.equal(page.headers.get('cache-control'),'no-store');
  const feed=await page.json();
  assert.equal(feed.items.length,1);
  assert.equal(feed.items[0].text,text);
  assert.deepEqual(Object.keys(feed.items[0]).sort(),['createdAt','id','text']);
  assert.equal(feed.nextAfter,feed.items[0].id);
  assert.equal(feed.hasMore,false);
});
test('read route is private, missing secrets fail closed and unauthorized requests reveal no data',async t=>{
  const {env,post,admin}=fixture(t);
  await post('私人建议');
  for(const req of [
    new Request('https://test.invalid/v1/admin/feedback'),
    new Request('https://test.invalid/v1/admin/feedback',{headers:{authorization:'Bearer wrong'}}),
    new Request('https://test.invalid/v1/feedback'),
    new Request('https://test.invalid/v1/admin/feedback',{method:'DELETE',headers:{authorization:'Bearer '+token}}),
  ]){
    const r=await worker.fetch(req,env);
    assert.equal(r.status,404); assert.deepEqual(await r.json(),{error:'not found'});
  }
  assert.equal((await worker.fetch(new Request('https://test.invalid/v1/admin/feedback',{headers:{authorization:'Bearer '+token}}),{FEEDBACK_DB:env.FEEDBACK_DB})).status,404);
  assert.equal((await admin('?after=-1')).status,400);
  assert.equal((await admin('?limit=51')).status,400);
});
test('validation rejects empty, oversize, malformed, control and extra fields without storing',async t=>{
  const {sqlite,env,post}=fixture(t);
  for(const [text,id] of [[' ',undefined],['X'.repeat(501),undefined],['a\0b',undefined],['suggestion','bad']]){
    assert.equal((await post(text,id)).status,400);
  }
  for(const raw of [
    '{"text":"x","requestId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","deviceId":"private"}',
    '{"bad":',
    'x'.repeat(4097),
  ]){
    const r=await worker.fetch(new Request('https://test.invalid/v1/feedback',{method:'POST',headers:{'content-type':'application/json'},body:raw}),env);
    assert.equal(r.status,400);
  }
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM feedback').get().n,0);
});
test('daily quota is atomic under parallel sends, replays still accepted; stable admin cursor pages',async t=>{
  const {sqlite,post,admin}=fixture(t);
  const jobs=Array.from({length:105},(_,i)=>post('测试 '+i,i.toString(16).padStart(32,'0')));
  const statuses=(await Promise.all(jobs)).map(r=>r.status);
  assert.equal(statuses.filter(s=>s===201).length,100);
  assert.equal(statuses.filter(s=>s===429).length,5);
  const stored=sqlite.prepare('SELECT request_id,message FROM feedback LIMIT 1').get();
  assert.equal((await post(stored.message,stored.request_id)).status,200);
  let cursor=0,ids=[];
  do {
    const response=await admin('?limit=13&after='+cursor);
    assert.equal(response.status,200);
    const p=await response.json();
    ids.push(...p.items.map(x=>x.id)); cursor=p.nextAfter;
    if(!p.hasMore) break;
  } while (ids.length<120);
  assert.equal(ids.length,100);assert.equal(new Set(ids).size,100);
  assert.deepEqual((await (await admin('?after='+cursor)).json()).items,[]);
  assert.deepEqual(ids,[...ids].sort((a,b)=>a-b));
});
test('retention hides stale rows immediately and scheduled cleanup actually deletes them',async t=>{
  const {sqlite,env,admin,post}=fixture(t);
  sqlite.prepare('INSERT INTO feedback(request_id,message,created_at) VALUES(?,?,?)')
    .run('0'.repeat(32),'old',Date.now()-91*86_400_000);
  await post('new');
  assert.equal((await (await admin()).json()).items.length,1);
  await worker.scheduled({},env);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM feedback').get().n,1);
});
test('storage failure returns service unavailable rather than confirmation or internal error',async()=>{
  const resp=await worker.fetch(new Request('https://test.invalid/v1/feedback',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:'hello',requestId:'f'.repeat(32)})}),{FEEDBACK_DB:{prepare(){throw Error('database detail secret')}}});
  assert.equal(resp.status,503); assert.deepEqual(await resp.json(),{error:'service unavailable'});
});
