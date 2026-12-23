import test from 'node:test';
import assert from 'node:assert/strict';
import { placeDesktopPhone, PHONE_MENU_WIDTH, PHONE_MENU_SPACE } from '../renderer/phone-layout.mjs';
const box=(left,top,right,bottom)=>({left,top,right,bottom});
const normal={width:1280,height:720,phoneWidth:40,phoneHeight:42};
const pad=(PHONE_MENU_WIDTH-normal.phoneWidth)/2;
const cluster=p=>box(p.left-pad,p.top-PHONE_MENU_SPACE,p.left+normal.phoneWidth+pad,p.top+normal.phoneHeight);
const overlaps=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
function assertFits(p,viewport,...obstacles) {
  const r=cluster(p);
  assert.ok(r.left>=0&&r.top>=0&&r.right<=viewport.width&&r.bottom<=viewport.height);
  for(const b of obstacles) assert.equal(overlaps(r,b),false);
}
test('no nest: first launch beside the visible cat, within screen including join affordance',()=>{
  const cat=box(587,610,693,719);
  const p=placeDesktopPhone({...normal,cat});
  assertFits(p,normal,cat);
  assert.ok(p.left>cat.right && p.left-cat.right<40);
  assert.ok(p.top>=cat.top && p.top+normal.phoneHeight<normal.height);
});
test('a roaming cat keeps the unpaired phone stationary until it would cover the controls',()=>{
  const cat=box(587,610,693,719);
  const previous=placeDesktopPhone({...normal,cat});
  const away=box(100,610,206,719);
  assert.deepEqual(placeDesktopPhone({...normal,cat:away,previous}),previous);
  const nearby=box(previous.left+5,610,previous.left+105,719);
  const moved=placeDesktopPhone({...normal,cat:nearby,previous});
  assert.notDeepEqual(moved,previous);
  assertFits(moved,normal,nearby);
});
test('an existing nest gets a neighboring phone whether the cat is docked or roaming',()=>{
  const nest=box(12,320,130,353);
  const cat=box(23,250,110,345);
  const docked=placeDesktopPhone({...normal,cat,nest});
  assertFits(docked,normal,cat,nest);
  assert.ok(docked.left>nest.right && docked.left-nest.right<40);
  const away=box(400,610,500,719);
  const empty=placeDesktopPhone({...normal,cat:away,nest,previous:docked});
  assert.deepEqual(empty,docked);
});
test('right, top, and bottom edge anchors keep the phone and join affordance in bounds',()=>{
  for(const cat of [box(1168,610,1275,720),box(570,-22,690,96),box(0,610,108,720)]){
    const p=placeDesktopPhone({...normal,cat});
    assertFits(p,normal,cat);
  }
  const viewport={...normal,width:640,height:400};
  const nest=box(16,0,135,35),cat=box(16,-44,135,35);
  assertFits(placeDesktopPhone({...viewport,nest,cat}),viewport,nest,cat);
});
