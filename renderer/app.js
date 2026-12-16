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
let grab = null;
const DRAG_THRESHOLD = 6;
let lastCuddleSentAt = 0;

function sendLocalCuddle() {
  const now = Date.now();
  if (now - lastCuddleSentAt < 900) return;
  lastCuddleSentAt = now;
  window.pet?.sendCuddle?.();
}

function moveGrab(e) {
  if (!grab.moved && Math.hypot(e.clientX - grab.px, e.clientY - grab.py) < DRAG_THRESHOLD) return;
  grab.moved = true;
  const w = screenToWorld(e.clientX, e.clientY);
  brain.x = Math.max(-brain.bounds, Math.min(brain.bounds, w.x + grab.offsetX));
  brain.y = Math.max(0, w.y + grab.offsetY);
}

window.addEventListener('pointermove', (e) => {
  if (grab) {
    if (grab.id !== e.pointerId) return;
    moveGrab(e);
    setInteractive(true);
    return;
  }
  setInteractive(catHit(e.clientX, e.clientY));
});

window.addEventListener('pointerdown', (e) => {
  if (grab || e.button !== 0 || !catHit(e.clientX, e.clientY)) return;
  const w = screenToWorld(e.clientX, e.clientY);
  grab = {
    id: e.pointerId, px: e.clientX, py: e.clientY, moved: false,
    offsetX: cat.root.position.x - w.x,
    offsetY: cat.root.position.y - w.y,
  };
  brain.beginDrag();
  setInteractive(true);
  try {
    e.target.setPointerCapture?.(e.pointerId);
  } catch {}
});

function endGrab(e, cancelled = false) {
  if (!grab || (e.pointerId != null && grab.id !== e.pointerId)) return;
  if (!cancelled) moveGrab(e);
  const moved = grab.moved;
  grab = null;
  if (!cancelled && !moved) {
    brain.dragging = false;
    brain.pet();
    sendLocalCuddle();
  } else {
    brain.drop();
  }
  setInteractive(!cancelled && catHit(e.clientX, e.clientY));
}

window.addEventListener('pointerup', (e) => endGrab(e));
window.addEventListener('pointercancel', (e) => endGrab(e, true));
window.addEventListener('lostpointercapture', (e) => endGrab(e, true));
window.addEventListener('blur', (e) => endGrab(e, true));

window.addEventListener('dblclick', (e) => {
  if (catHit(e.clientX, e.clientY)) brain.cuddle();
});

// 鼠标离开窗口时兜底恢复穿透
window.addEventListener('pointerleave', () => {
  if (!grab) setInteractive(false);
});
setInterval(() => {
  if (!interactive) return;
  if (grab) return;
  setInteractive(false);
}, 4000);

// ---------------- 与主进程通信 ----------------
// 托盘/主进程下发的命令：集中在这里，便于测试时直接调用
const incomingReceipts = new Set();
const resultLabels = {
  sending: '正在发送贴贴…', received: 'TA 已收到',
  'peer-offline': 'TA 不在线，未扣次数', 'local-offline': '本机未连上，未发送',
  limit: '免费次数已用完', busy: '上一条贴贴还在发送',
  unpaired: '还没配对', paused: '贴贴同步已暂停',
  'test-used': '本机已用过免费测试', 'peer-upgrade': '请让 TA 更新 Aria 后再测试',
  forwarded: '已转发，旧版无法确认收到', unconfirmed: '未确认送达，请查看剩余次数',
};
let resultUntil = 0;
function showTouchResult(value) {
  const bubble = document.getElementById('touch-result');
  if (!bubble || !resultLabels[value?.status]) return;
  bubble.textContent = value.test && value.status === 'received'
    ? '测试成功，未扣次数' : resultLabels[value.status];
  bubble.dataset.kind = value.status;
  bubble.hidden = false;
  resultUntil = performance.now() + (value.status === 'sending' ? 8100 : 3600);
}
function tickTouchResult() {
  if (!resultUntil) return;
  const bubble = document.getElementById('touch-result');
  if (performance.now() >= resultUntil || !cat.root.visible) {
    bubble.hidden = true;
    resultUntil = 0;
    return;
  }
  const pos = worldToScreen(cat.root.position.x, cat.root.position.y + 1.55);
  bubble.style.left = Math.max(8, Math.min(window.innerWidth-bubble.offsetWidth-8, pos.x-bubble.offsetWidth/2)) + 'px';
  bubble.style.top = Math.max(8, pos.y-bubble.offsetHeight-4) + 'px';
}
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
      if (typeof value?.id === 'string' && incomingReceipts.size < 8) incomingReceipts.add(value.id);
      break;
    case 'cuddle-result':
      showTouchResult(value);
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
  if (incomingReceipts.size && cat.ready && !cat.loadError && brain.state === 'cuddle') {
    for (const id of incomingReceipts) window.pet?.confirmCuddleRender?.(id);
    incomingReceipts.clear();
  } else if (incomingReceipts.size && brain.state !== 'cuddle') {
    incomingReceipts.clear();
  }
  tickTouchResult();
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
