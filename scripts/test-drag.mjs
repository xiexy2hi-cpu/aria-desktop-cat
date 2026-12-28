import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PetBrain } from '../renderer/behavior.js';
import { DEFAULT_POSE } from '../renderer/pose.js';

const noon = new Date(2026, 11, 15, 12, 0);
function makeBrain() {
  return new PetBrain({ pose: { ...DEFAULT_POSE } });
}
function advance(brain, seconds) {
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i++) brain.update(1 / 60, noon, i / 60);
}

test('左右拖动产生相反倾角并限制位置', () => {
  for (const direction of [-1, 1]) {
    const brain = makeBrain();
    brain.beginDrag();
    brain.setDragTarget(direction * 3, 1);
    advance(brain, 0.2);
    assert.ok(brain.x * direction > 0);
    assert.ok(brain.pose.dragTilt * direction < 0);
    brain.setDragTarget(direction * 100, -10);
    advance(brain, 2);
    assert.ok(Math.abs(brain.x) <= brain.bounds);
    assert.ok(brain.y >= 0);
  }
});

test('上下拖动改变形变，松手后惯性下落并恢复', () => {
  const brain = makeBrain();
  brain.beginDrag();
  brain.setDragTarget(1, 3);
  advance(brain, 0.2);
  assert.ok(brain.pose.squashY > 1);
  brain.setDragTarget(1, 0);
  advance(brain, 0.12);
  assert.ok(brain.pose.squashY < 1);
  const x = brain.x;
  const y = brain.y;
  brain.drop();
  advance(brain, 1.5);
  assert.equal(brain.y, 0);
  assert.ok(brain.x >= x && y > 0);
  assert.notEqual(brain.state, 'fall');
  assert.ok(Math.abs(brain.pose.dragTilt) < 0.02);
});

test('高处松手后先收腿缓冲，再恢复坐姿', () => {
  const brain = makeBrain();
  brain.beginDrag();
  brain.setDragTarget(0, 2);
  advance(brain, 1);
  brain.drop();
  advance(brain, 0.2);
  assert.equal(brain.state, 'fall');
  for (let i = 0; i < 60 && brain.state === 'fall'; i++) advance(brain, 1/60);
  assert.equal(brain.state, 'land');
  assert.equal(brain.y, 0);
  advance(brain, 0.05);
  assert.ok(brain.pose.squashY < 1);
  advance(brain, 0.3);
  assert.equal(brain.state, 'rise');
  advance(brain, 0.2);
  assert.equal(brain.state, 'sit');
});

test('白天睡醒伸展，饭后理毛，扑空后观察', () => {
  const b = makeBrain();
  for (const [start, next, end] of [['sleep','wake','stretch'], ['eat','groom','sit'], ['pounce','watch','groom']]) {
    b.setState(start, 0.1);
    if (b.pouncePlan) b.pouncePlan.success = false;
    advance(b, 0.15);
    assert.equal(b.state, next);
    advance(b, b.duration);
    assert.equal(b.state, end);
  }
});

test('摸下巴、碰尾、轻抚翻肚、急点躲避', () => {
  const b = makeBrain();
  b.spawnHearts = () => {};
  b.touch('tail');
  assert.equal(b.state, 'tail');
  advance(b, 1.5);
  b.touch('chin');
  assert.equal(b.state, 'chin');
  for (let i=0;i<3;i++) { advance(b, 0.7); b.touch('head'); }
  assert.equal(b.state, 'belly');
  advance(b, 4);
  for (let i=0;i<3;i++) { advance(b, 0.15); b.touch('head'); }
  assert.equal(b.state, 'annoyed');
});

test('静默中轻触只动耳朵，早晨自动醒来', () => {
  const b = makeBrain();
  b.update(0.02, new Date(2026,11,15,23,0), 1);
  b.touch('head');
  assert.equal(b.state, 'sleep');
  assert.ok(b.earTime > 0);
  b.update(0.02, new Date(2026,11,16,6,30), 2);
  assert.equal(b.state, 'wake');
});
