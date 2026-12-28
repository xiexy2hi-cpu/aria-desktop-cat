import test from 'node:test';
import assert from 'node:assert/strict';
import { createClicks } from '../renderer/clicks.js';
import { gesture } from '../renderer/strokes.js';

test('轻抚需要横向折返，限制连续反馈，提起转为拖拽', () => {
  const move = gesture({ x: 50, y: 50 }, 1);
  assert.equal(move(60, 51, 0), 'pending');
  assert.equal(move(57, 52, 30), 'pending');
  assert.equal(move(50, 50, 90), 'stroke');
  assert.equal(move(40, 50, 120), 'stroking');
  assert.equal(move(50, 50, 170), 'stroking');
  move(40, 50, 750);
  assert.equal(move(50, 50, 800), 'stroke');
  assert.equal(move(50, 40, 820), 'drag');
});

test('宽幅横移和垂直位移直接拖动', () => {
  for (const [x,y] of [[30,0],[-30,0],[0,6],[0,-6]]) {
    assert.equal(gesture({x:0,y:0}, 1)(x,y,0), 'drag');
  }
});

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events = [];
  const clicks = createClicks((kind, p) => events.push([kind, p.zone]));
  const point = (time, x = 0) => ({ time, x, y: 0, zone: x ? 'tail' : 'head', held: 0.04 });
  function tap(time, x) {
    clicks.down(point(time, x));
    clicks.up(point(time, x));
  }
  return { clicks, events, tap, point, tick: ms => t.mock.timers.tick(ms) };
}

test('单击只执行一次，保留触摸区域', t => {
  const { tap, events, tick } = setup(t);
  tap(0, 20);
  tick(499);
  assert.deepEqual(events, []);
  tick(1000);
  assert.deepEqual(events, [['single', 'tail']]);
});

test('第二次按下即撤销单击，即使松手超过判定窗口', t => {
  const { tap, events, tick, clicks, point } = setup(t);
  tap(0);
  tick(460);
  clicks.down(point(460));
  tick(150);
  clicks.up(point(460));
  tick(1000);
  assert.deepEqual(events, [['double', 'head']]);
});

test('第二次按下改拖动或取消，不补发单击', t => {
  const { tap, events, tick, clicks, point } = setup(t);
  tap(0);
  clicks.down(point(150));
  clicks.cancel();
  tick(800);
  assert.deepEqual(events, []);
});

test('远距离点击分开处理，原地三击保留躲避', t => {
  const { tap, events, tick } = setup(t);
  tap(0);
  tap(150, 20);
  tick(600);
  tap(900);
  tap(1000);
  tap(1100);
  tick(800);
  assert.deepEqual(events.map(e => e[0]), ['single', 'single', 'double', 'rapid']);
});

test('长按释放立即响应', t => {
  const { clicks, events, point } = setup(t);
  clicks.down(point(0));
  clicks.up({ ...point(0), held: 0.8 });
  assert.equal(events.length, 1);
});
