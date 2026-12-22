import {test} from 'node:test';
import assert from 'node:assert/strict';
import {placeBubbles,intersects} from '../renderer/bubble-layout.mjs';
const sizes=[{width:200,height:48},{width:220,height:52},{width:75,height:28}];
const rect=(left,top,w,h)=>({left,top,right:left+w,bottom:top+h});
test('three concurrent bubbles avoid one another, enlarged cat, bed and all controls at every desktop edge',()=>{
  for(const width of [640,1024,1920]) for(const height of [480,768]) {
    for(const scale of [0.7,1,1.6]) for(const x of [0,width/2-55,width-110]) for(const y of [0,height/2,height-110]) {
      const cat=rect(x,y,108*scale,108*scale);
      const props=[rect(x-30,y+70,170*scale,80*scale),rect(x+115*scale,y+30,76,36),rect(x+115*scale,y-15,92,32),rect(x-15,y-50,150,40)];
      const boxes=placeBubbles({width,height},cat,props,sizes);
      assert.ok(boxes.every(Boolean), JSON.stringify({width,height,cat,props,boxes}));
      const occupied=[cat,...props];
      for(const b of boxes){
        assert.ok(b.left>=8 && b.top>=8 && b.right<=width-8 && b.bottom<=height-8);
        assert.ok(occupied.every(r=>!intersects(r,b,12)));
        occupied.push(b);
      }
    }
  }
});
test('no overlap in a crowded viewport; defer rather than clamp onto another notice, then fit when space clears',()=>{
  const cat=rect(40,45,100,90);
  const viewport={width:280,height:200};
  const blockers=[rect(0,0,280,170)];
  const result=placeBubbles(viewport,cat,blockers,sizes);
  assert.deepEqual(result,[null,null,null]);
  const recovered=placeBubbles({width:640,height:480},cat,[],sizes);
  assert.ok(recovered.every(Boolean));
});
test('normal viewport prefers a nearby position above the rendered sprite',()=>{
  const cat=rect(250,300,110,110);
  const [b]=placeBubbles({width:640,height:480},cat,[],[sizes[0]]);
  assert.equal(b.bottom,cat.top-12);
  assert.equal((b.left+b.right)/2,(cat.left+cat.right)/2);
});
