import * as THREE from 'three';
import { createFramesCat } from './catFrames.js';
import { PetBrain } from './behavior.js';
import { createClicks } from './clicks.js';
import { gesture } from './strokes.js';
import { Sound } from './audio.js';

const canvas = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: false, powerPreference: 'high-performance' });
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.sortObjects = true;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-6, 6, 4, -4, 0.1, 60);
camera.position.set(0, 0, 12);

// ---------------- 灯光：主光 + 冷色轮廓光 + 暖色补光 ----------------
scene.add(new THREE.HemisphereLight(0xffffff, 0xa9bccd, 0.95));
const key = new THREE.DirectionalLight(0xfff3e4, 1.5);
key.position.set(3.5, 5, 6);
scene.add(key);
const rim = new THREE.DirectionalLight(0xbcd7ff, 1.25);
rim.position.set(-4, 3.5, -5);
scene.add(rim);
const fill = new THREE.DirectionalLight(0xffe6cf, 0.55);
fill.position.set(-3, 1.5, 4);
scene.add(fill);

// ---------------- 对象 ----------------
const cat = createFramesCat();
scene.add(cat.root);
scene.add(cat.shadow);

const brain = new PetBrain(cat);
cat.bindBrain?.(brain);
scene.add(brain.fx);

const sound = new Sound();
brain.onSound = (k) => { if (!brain.silent) sound.play(k); };

// ---------------- 布局 ----------------
const PPU_BASE = 66;
let ppu = PPU_BASE;
let scaleSetting = 1;
let interactive = false;
let silentNow = false;

function layout() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  ppu = PPU_BASE * scaleSetting;
  cat.setPixelSize?.(1 / (ppu * renderer.getPixelRatio()));
  const halfH = h / (2 * ppu);
  const halfW = halfH * (w / h);
  camera.left = -halfW;
  camera.right = halfW;
  camera.top = halfH;
  camera.bottom = -halfH;
  const bottomPx = Math.max(4, h * 0.006);
  camera.position.set(0, halfH - bottomPx / ppu, 12);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  brain.setBounds(halfW - 0.9);
}

// ---------------- 屏幕/世界坐标 ----------------
function screenToWorld(px, py) {
  const v = new THREE.Vector3((px / window.innerWidth) * 2 - 1, -(py / window.innerHeight) * 2 + 1, 0);
  v.unproject(camera);
  return { x: v.x, y: v.y };
}

function hitZone(px, py) {
  const uv = cat.hitUV(px, py, camera);
  if (!uv) return null;
  const localX = (uv.x - 0.5) * cat.quad.geometry.parameters.width;
  const localY = (uv.y - 0.5) * cat.quad.geometry.parameters.height + cat.quad.position.y / cat.quad.scale.y;
  if (localX > 0.26 && localY < 0.56) return 'tail';
  if (localY >= 0.58 && localY < 0.8) return 'chin';
  return 'head';
}
const catHit = (x, y) => !!hitZone(x, y);

function setInteractive(v) {
  if (v === interactive) return;
  interactive = v;
  window.pet?.setInteractive(v);
}

// ---------------- 输入 ----------------
let dragging = false;
let downPt = { x: 0, y: 0 };
let grabOffset = { x: 0, y: 0 };
let dragPointerId = null;
let dragMoved = false;
let classify, stroked, dragTimer;
let lastCuddleSentAt = 0;

function sendLocalCuddle() {
  const now = Date.now();
  if (now - lastCuddleSentAt < 900) return;
  lastCuddleSentAt = now;
  window.pet?.sendCuddle?.();
}

const clicks = createClicks((action, tap) => {
  if (brain.dragging || brain.y > 0 || brain.state === 'fall') return;
  if (brain.silent || brain.state === 'sleep' || brain.state === 'nap') {
    brain.earTime = 0.42;
    return;
  }
  if (action === 'single') {
    brain.touch(tap.zone, tap.held);
  } else {
    brain.strokes = brain.rapidCount = 0;
    brain.touchGap = Infinity;
    if (action === 'rapid') {
      brain.setState('annoyed', 1.25);
      return;
    }
    brain.cuddle();
  }
  if (tap.trusted) sendLocalCuddle();
});

function moveDrag(x, y) {
  if (!brain.dragging) {
    clicks.cancel();
    brain.beginDrag();
  }
  const w = screenToWorld(x, y);
  brain.setDragTarget(w.x + grabOffset.x, w.y + grabOffset.y);
  setInteractive(true);
}

window.addEventListener('pointermove', (e) => {
  if (dragging) {
    if (e.pointerId !== dragPointerId) return;
    dragMoved ||= Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y) >= 6;
    if (!dragMoved) return;
    const action = brain.dragging || brain.y > 0 ? 'drag' : classify(e.clientX, e.clientY, e.timeStamp);
    if (action === 'pending') {
      if (!dragTimer) dragTimer = setTimeout(() => moveDrag(lastPointer.x, lastPointer.y), 220);
      return;
    }
    clearTimeout(dragTimer);
    dragTimer = null;
    if (action === 'drag') moveDrag(e.clientX, e.clientY);
    if (action === 'stroke') {
      clicks.cancel();
      brain.touch(downPt.zone);
      if (!stroked && e.isTrusted && !brain.silent && !['sleep', 'nap'].includes(brain.state)) sendLocalCuddle();
      stroked = true;
    }
    return;
  }
  setInteractive(catHit(e.clientX, e.clientY));
});

window.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || dragging) return;
  const zone = hitZone(e.clientX, e.clientY);
  if (!zone) return;
  dragging = true;
  dragPointerId = e.pointerId;
  dragMoved = false;
  downPt = { x: e.clientX, y: e.clientY, zone, time: e.timeStamp };
  classify = gesture(downPt, scaleSetting);
  stroked = false;
  brain.earTime = 0.42;
  clicks.down(downPt);
  const w = screenToWorld(e.clientX, e.clientY);
  grabOffset = { x: brain.x - w.x, y: brain.y - w.y };
  setInteractive(true);
  try {
    e.target.setPointerCapture?.(e.pointerId);
  } catch {}
});

window.addEventListener('pointerup', (e) => {
  if (!dragging || e.pointerId !== dragPointerId) return;
  if (dragTimer) {
    clearTimeout(dragTimer);
    dragTimer = null;
    moveDrag(e.clientX, e.clientY);
  }
  dragging = false;
  dragPointerId = null;
  dragMoved ||= Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y) >= 6;
  if (!dragMoved && brain.y === 0) {
    clicks.up({ ...downPt, held: (e.timeStamp - downPt.time) / 1000, trusted: e.isTrusted });
  } else {
    clicks.cancel();
    if (brain.dragging) brain.drop();
  }
  setInteractive(catHit(e.clientX, e.clientY));
});

function cancelDrag(e) {
  if (!dragging || e.pointerId !== dragPointerId) return;
  clearTimeout(dragTimer);
  dragTimer = null;
  clicks.cancel();
  dragging = false;
  dragPointerId = null;
  if (brain.dragging) brain.drop();
  setInteractive(false);
}

window.addEventListener('pointercancel', cancelDrag);
window.addEventListener('lostpointercapture', cancelDrag);

window.addEventListener('blur', () => {
  clicks.cancel();
  cancelDrag({ pointerId: dragPointerId });
});

// 鼠标离开窗口时兜底恢复穿透
window.addEventListener('pointerleave', () => {
  lastPointer.known = false;
  if (!dragging) setInteractive(false);
});

// ---------------- 与主进程通信 ----------------
// 托盘/主进程下发的命令：集中在这里，便于测试时直接调用
function handleCommand({ cmd, value } = {}) {
  if (['sleep', 'pounce', 'feed', 'cuddle', 'remote-cuddle', 'pet'].includes(cmd)) clicks.cancel();
  switch (cmd) {
    case 'pounce':
      if (!brain.silent) brain.setState('pounce');
      break;
    case 'feed':
      if (!brain.silent) brain.setState('eat');
      break;
    case 'sleep':
      brain.setState('sleep', 120);
      break;
    case 'pet':
      brain.pet();
      sendLocalCuddle();
      break;
    case 'cuddle':
      brain.cuddle();
      sendLocalCuddle();
      break;
    case 'remote-cuddle':
      brain.remotePet();
      break;
    case 'meow':
      brain.meow();
      break;
    case 'scale':
      scaleSetting = value;
      layout();
      break;
    case 'mute':
      sound.muted = !!value;
      break;
    case 'tonight':
      brain.tonightAwake = !!value;
      break;
    default:
      break;
  }
}

async function boot() {
  layout();
  window.addEventListener('resize', layout);

  const settings = (await window.pet?.getPetSettings?.()) || {};
  if (typeof settings.scale === 'number') {
    scaleSetting = settings.scale;
    layout();
  }
  if (settings.mute) sound.muted = true;

  window.pet?.onCommand?.(handleCommand);

  // 启动时立刻按作息进入状态
  brain.pick(new Date());
}

// ---------------- 主循环 ----------------
const clock = new THREE.Clock();
let lastSilent = null;

function frame() {
  const dt = Math.min(0.05, clock.getDelta());
  const now = new Date();
  const t = performance.now() / 1000;

  if (interactive) {
    const w = screenToWorld(lastPointer.x, lastPointer.y);
    brain.pointerX = w.x;
  } else {
    brain.pointerX = null;
  }

  brain.update(dt, now, t);
  cat.applyPose(dt, t);

  if (brain.silent !== lastSilent) {
    lastSilent = brain.silent;
    window.pet?.setOpacity?.(brain.silent ? 0.55 : 1);
  }

  renderer.render(scene, camera);
  if (!dragging && lastPointer.known && interactive) {
    setInteractive(catHit(lastPointer.x, lastPointer.y));
  }
  requestAnimationFrame(frame);
}

const lastPointer = { x: 0, y: 0 };
window.addEventListener('pointermove', (e) => {
  lastPointer.known = true;
  lastPointer.x = e.clientX;
  lastPointer.y = e.clientY;
});

boot();
requestAnimationFrame(frame);

// 调试入口（F12 控制台可用）
window.__pet = { brain, cat, camera, renderer, scene, cmd: handleCommand };
