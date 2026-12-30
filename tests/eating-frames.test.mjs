import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { frameDrawRect } from '../renderer/frame-calibration.mjs';

test('the larger third eating frame is uniformly calibrated around the common ground line', () => {
  for (const size of [1024,512,256]) {
    const [x,y,w,h] = frameDrawRect('eat_3',size);
    assert.equal(w,h,'no aspect-ratio distortion');
    assert.equal(w,size*.92);
    assert.ok(x>=0 && y>=0 && x+w<=size && y+h<=size);
    assert.ok(Math.abs(y + h*(940/1024) - size*(940/1024)) < 0.00001,'feet stay on the same baseline');
  }
});
test('head lift and all other sprite art retain their existing proportions', () => {
  const names=['eat_1','eat_2','sit_1','walk_2','groom_3','hang','cuddle_2'];
  for (const name of names) assert.deepEqual(frameDrawRect(name,512),[0,0,512,512]);
  const src=readFileSync(new URL('../renderer/catFrames.js',import.meta.url),'utf8');
  assert.match(src,/cx\.drawImage\(img, \.\.\.frameDrawRect\(name, TEX_SIZE\)\)/);
  assert.ok(src.indexOf('frameDrawRect(name, TEX_SIZE)') < src.indexOf('cx.getImageData'), 'hit mask must be built from calibrated art');
  assert.match(src,/eat: \['eat_1', 'eat_2', 'eat_3'\]/);
});
