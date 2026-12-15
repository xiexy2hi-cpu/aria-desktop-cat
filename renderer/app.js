import * as THREE from 'three';
import { createFramesCat } from './catFrames.js';
import { PetBrain } from './behavior.js';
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
brain.onSound = (k) => sound.play(k);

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
function worldToScreen(x, y) {
  const v = new THREE.Vector3(x, y, 0).project(camera);
  return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
}

function screenToWorld(px, py) {
  const v = new THREE.Vector3((px / window.innerWidth) * 2 - 1, -(py / window.innerHeight) * 2 + 1, 0);
  v.unproject(camera);
  return { x: v.x, y: v.y };
}

function catHit(px, py) {
  if (!cat.root.visible) return false;
  const s = worldToScreen(cat.root.position.x, cat.root.position.y + 0.62);
  return Math.abs(px - s.x) < 0.60 * ppu && Math.abs(py - s.y) < 0.66 * ppu;
}

function setInteractive(v) {
  if (v === interactive) return;
  interactive = v;
  window.pet?.setInteractive(v);
}

// ---------------- 输入 ----------------
let dragging = false;
let downPt = { x: 0, y: 0 };
let grabOffset = 0;
let lastCuddleSentAt = 0;

function sendLocalCuddle() {
  const now = Date.now();
  if (now - lastCuddleSentAt < 900) return;
  lastCuddleSentAt = now;
  window.pet?.sendCuddle?.();
}

window.addEventListener('pointermove', (e) => {
  if (dragging) {
    const w = screenToWorld(e.clientX, e.clientY);
    brain.x = Math.max(-brain.bounds, Math.min(brain.bounds, w.x + grabOffset));
    brain.y = Math.max(0, w.y);
    brain.state = 'drag';
    setInteractive(true);
    return;
  }
  setInteractive(catHit(e.clientX, e.clientY));
});

window.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  if (!catHit(e.clientX, e.clientY)) return;
  dragging = true;
  downPt = { x: e.clientX, y: e.clientY };
  grabOffset = cat.root.position.x - screenToWorld(e.clientX, e.clientY).x;
  brain.dragging = true;
  brain.dragYaw = 0.15;
  brain.state = 'drag';
  setInteractive(true);
  try {
    e.target.setPointerCapture?.(e.pointerId);
  } catch {}
});

window.addEventListener('pointerup', (e) => {
  if (!dragging) return;
  dragging = false;
  const moved = Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y);
  if (moved < 6) {
    brain.dragging = false;
    brain.pet();
    sendLocalCuddle();
  } else {
    brain.drop();
  }
  setInteractive(catHit(e.clientX, e.clientY));
});

window.addEventListener('dblclick', (e) => {
  if (catHit(e.clientX, e.clientY)) brain.cuddle();
});

// 鼠标离开窗口时兜底恢复穿透
window.addEventListener('pointerleave', () => {
  if (!dragging) setInteractive(false);
});
setInterval(() => {
  if (!interactive) return;
  if (dragging) return;
  setInteractive(false);
}, 4000);

// ---------------- 与主进程通信 ----------------
// 托盘/主进程下发的命令：集中在这里，便于测试时直接调用
function handleCommand({ cmd, value } = {}) {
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

  // 先接收命令并启动动画；读取外观失败也不能中断贴贴。
  window.pet?.onCommand?.(handleCommand);
  brain.pick(new Date());

  try {
    const settings = (await window.pet?.getPetSettings?.()) || {};
    if (typeof settings.scale === 'number') {
      scaleSetting = settings.scale;
      layout();
    }
    if (typeof settings.mute === 'boolean') sound.muted = settings.mute;
  } catch (error) {
    console.warn('[startup] 读取外观设置失败，沿用默认值', error);
  }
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
  requestAnimationFrame(frame);
}

const lastPointer = { x: 0, y: 0 };
window.addEventListener('pointermove', (e) => {
  lastPointer.x = e.clientX;
  lastPointer.y = e.clientY;
});

boot();
requestAnimationFrame(frame);

// 调试入口（F12 控制台可用）
window.__pet = { brain, cat, camera, renderer, scene, cmd: handleCommand };

const e2eRemote = { count: 0, state: '', frame: 0 };
const realRemotePet = brain.remotePet.bind(brain);
brain.remotePet = () => {
  realRemotePet();
  e2eRemote.count++;
  e2eRemote.state = brain.state;
  e2eRemote.frame = renderer.info.render.frame;
};
window.ariaE2E = {
  read: () => ({ ...e2eRemote, drawnFrame: renderer.info.render.frame }),
  tap: () => {
    const {x, y} = worldToScreen(cat.root.position.x, cat.root.position.y + .62);
    if (!catHit(x, y)) return false;
    for (const type of ['pointerdown', 'pointerup']) {
      canvas.dispatchEvent(new PointerEvent(type, {bubbles: true, button: 0, clientX: x, clientY: y, pointerId: 1}));
    }
    return true;
  },
};
