import { makeDesktopPairControls } from './desktop-pair.mjs';
import * as THREE from 'three';
import { createFramesCat } from './catFrames.js';
import { PetBrain } from './behavior.js';
import { Sound } from './audio.js';
import { edgeDrop, nestWorld } from './nest.mjs';
import { mountNestPreview, nestLift, paintNest } from './nest-preview.mjs';
import { makeSignalMenu, signalLabels } from './signals-menu.mjs';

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
const petLayer = new THREE.Group();
scene.add(petLayer);
const cat = createFramesCat();
petLayer.add(cat.root);
petLayer.add(cat.shadow);

const brain = new PetBrain(cat);
cat.bindBrain?.(brain);
petLayer.add(brain.fx);

const sound = new Sound();
brain.onSound = (k) => sound.play(k);

// ---------------- 布局 ----------------
const PPU_BASE = 66;
let ppu = PPU_BASE;
let scaleSetting = 1;
let interactive = false;
let silentNow = false;
let nestAnchor = null;
let nestAt = null;
const nestPad = document.getElementById('desktop-nest');
const nestFront = document.getElementById('nest-front');
const nestContact = document.getElementById('nest-contact');
const nestPreview = mountNestPreview(nestPad, (x, lift) => worldToScreen(x, lift - petLayer.position.y));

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
  layoutNest();
  nestPreview.hide();
}

function layoutNest() {
  nestAt = nestWorld(nestAnchor, brain.bounds, innerHeight, ppu);
  // Give the raised bed's front wall room below the cat's feet at the taskbar.
  petLayer.position.y = nestLift(nestAt, innerHeight, ppu);
  const point = nestAt && worldToScreen(nestAt.x, 0);
  paintNest(nestPad, nestAt, point, ppu);
  paintNest(nestFront, nestAt, point, ppu);
}

function assignNest(anchor, initial = false) {
  const worldY = brain.y + petLayer.position.y;
  nestAnchor = anchor;
  layoutNest();
  if (nestAt) brain.x = nestAt.x;
  brain.y = initial ? 0 : Math.max(0, worldY - petLayer.position.y);
  brain.pose.x = brain.x;
  brain.pose.y = brain.y;
}

function keepNearNest(dt) {
  if (!nestAt || grab || brain.state === 'fall') return;
  const lo = Math.max(-brain.bounds, nestAt.x - 0.85);
  const hi = Math.min(brain.bounds, nestAt.x + 0.85);
  const clipped = Math.min(hi, Math.max(lo, brain.x));
  if (clipped !== brain.x) {
    const diff = clipped - brain.x;
    const speed = Math.min(1, dt * 4);
    brain.x = Math.abs(diff) < 0.025 ? clipped : brain.x + diff * speed;
    brain.pose.x = brain.x;
    if (brain.state === 'walk' || brain.state === 'run') brain.dir = Math.sign(diff);
  } else if (brain.state === 'sleep' || brain.state === 'nap') {
    // The nest stays visible, and sleepy Aria gradually settles into it.
    brain.x += (nestAt.x - brain.x) * Math.min(1, dt * 2);
    brain.pose.x = brain.x;
  }
}

// ---------------- 屏幕/世界坐标 ----------------
function worldToScreen(x, y) {
  const v = new THREE.Vector3(x, y + petLayer.position.y, 0).project(camera);
  return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
}

function screenToWorld(px, py) {
  const v = new THREE.Vector3((px / window.innerWidth) * 2 - 1, -(py / window.innerHeight) * 2 + 1, 0);
  v.unproject(camera);
  return { x: v.x, y: v.y - petLayer.position.y };
}

function catHit(px, py) {
  if (!cat.root.visible) return false;
  const s = worldToScreen(cat.root.position.x, cat.root.position.y + 0.62);
  return Math.abs(px - s.x) < 0.60 * ppu && Math.abs(py - s.y) < 0.66 * ppu;
}

const desktopPairControls = makeDesktopPairControls({ doc: document, api: window.pet });
const phone = document.getElementById('pair-phone');
const phoneSpeech = document.getElementById('pair-phone-speech');
let desktopPairKnown = false;
let desktopPaired = false;
let phoneBusy = false;
let speechUntil = 0;
const phoneMessages = {
  copied: '配对码已复制好了，喵！',
  paired: '已经配对好啦，喵！',
  busy: '邀请正在准备，等一下喵。',
  'create-failed': '还没生成配对码，检查网络后再试喵。',
  'copy-failed': '这次没复制成功，再点一下喵。',
};
function setDesktopInviteState(value) {
  if (typeof value?.paired !== 'boolean') return;
  desktopPairKnown = true;
  desktopPaired = value.paired;
  desktopPairControls.setPairState(value);
}
function phoneHit(px, py) {
  if (desktopPairControls.hit(px, py)) return true;
  if (!phone || phone.hidden) return false;
  const box = phone.getBoundingClientRect();
  return px >= box.left && px < box.right && py >= box.top && py < box.bottom;
}
function phoneSpeechLine(text, duration) {
  if (!phoneSpeech) return;
  phoneSpeech.textContent = text;
  phoneSpeech.hidden = false;
  speechUntil = performance.now() + duration;
}
function tickDesktopPhone() {
  if (!phone || !phoneSpeech) return;
  phone.hidden = !desktopPairKnown || desktopPaired || !!grab || !cat.ready || !cat.root.visible;
  if (!phone.hidden) {
    // Keep the phone by the nest even when the cat wanders. Without a nest,
    // it follows the cat so pairing is discoverable on the first launch.
    const pt = nestAt ? worldToScreen(nestAt.x, 0.25)
      : worldToScreen(cat.root.position.x, cat.root.position.y + .37);
    const gap = (nestAt ? .96 : .73) * ppu;
    const { offsetWidth: width, offsetHeight: height } = phone;
    const dx = pt.x + gap + width + 6 < innerWidth ? gap : -gap - width;
    phone.style.left = Math.round(Math.max(6, Math.min(innerWidth - width - 6, pt.x + dx))) + 'px';
    phone.style.top = Math.round(Math.max(6, Math.min(innerHeight - height - 2, pt.y - height / 2))) + 'px';
  }
  desktopPairControls.update({
    phoneBox: phone.hidden ? null : phone.getBoundingClientRect(),
    catPoint: worldToScreen(cat.root.position.x, cat.root.position.y + 1.55),
    catVisible: !!cat.ready && cat.root.visible && !grab,
    width: innerWidth, height: innerHeight,
  });
  if (speechUntil && performance.now() >= speechUntil) {
    phoneSpeech.hidden = true;
    speechUntil = 0;
  }
  if (!phoneSpeech.hidden) {
    const p = worldToScreen(cat.root.position.x, cat.root.position.y + 1.55);
    const left = Math.round(Math.max(8, Math.min(innerWidth - phoneSpeech.offsetWidth - 8, p.x - phoneSpeech.offsetWidth / 2)));
    phoneSpeech.style.left = left + 'px';
    phoneSpeech.style.top = Math.round(Math.max(8, p.y - phoneSpeech.offsetHeight - 8)) + 'px';
    phoneSpeech.style.setProperty('--tail-x', Math.round(Math.max(12, Math.min(phoneSpeech.offsetWidth - 12, p.x - left))) + 'px');
  }
}

phone?.addEventListener('click', async () => {
  if (phoneBusy || phone.hidden || grab || !window.pet?.copyDesktopInvite) return;
  phoneBusy = true;
  phone.disabled = true;
  phoneSpeechLine('在准备配对邀请，喵…', 12_000);
  try {
    const result = await window.pet.copyDesktopInvite();
    phoneSpeechLine(phoneMessages[result?.status] || phoneMessages['create-failed'], 3800);
    if (result?.status === 'paired') setDesktopInviteState({ paired: true });
  } catch {
    phoneSpeechLine(phoneMessages['create-failed'], 3800);
  } finally {
    phoneBusy = false;
    phone.disabled = false;
  }
});

function setInteractive(v) {
  if (v === interactive) return;
  interactive = v;
  window.pet?.setInteractive(v);
}

const signalMenu = makeSignalMenu(document, (signal) => {
  if (desktopPaired) window.pet?.sendCuddleSignal?.(signal);
  setInteractive(catHit(lastPointer.x, lastPointer.y) || phoneHit(lastPointer.x, lastPointer.y));
});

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

function moveGrab(e, showPreview = true) {
  if (!grab.moved && Math.hypot(e.clientX - grab.px, e.clientY - grab.py) < DRAG_THRESHOLD) return;
  grab.moved = true;
  const w = screenToWorld(e.clientX, e.clientY);
  brain.x = Math.max(-brain.bounds, Math.min(brain.bounds, w.x + grab.offsetX));
  brain.y = Math.max(0, w.y + grab.offsetY);
  if (showPreview) nestPreview.move(e.clientX, e.clientY, window.innerWidth, window.innerHeight, ppu, brain.bounds);
}

window.addEventListener('pointermove', (e) => {
  if (grab) {
    if (grab.id !== e.pointerId) return;
    if (typeof e.buttons === 'number' && !(e.buttons & 1)) {
      endGrab(e, true);
      return;
    }
    moveGrab(e);
    setInteractive(true);
    return;
  }
  if (signalMenu.isOpen() && !signalMenu.inZone(e.clientX, e.clientY)) signalMenu.close();
  setInteractive(signalMenu.isOpen() || catHit(e.clientX, e.clientY) || phoneHit(e.clientX, e.clientY));
});

window.addEventListener('pointerdown', (e) => {
  if (signalMenu.contains(e.target)) return;
  if (e.button === 0) signalMenu.close();
  if (grab || e.button !== 0 || phoneHit(e.clientX, e.clientY) || !catHit(e.clientX, e.clientY)) return;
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
  if (!cancelled) moveGrab(e, false);
  nestPreview.hide();
  const { moved, captureInterrupted } = grab;
  grab = null;
  if (!cancelled && !moved && !captureInterrupted) {
    brain.dragging = false;
    brain.pet();
    sendLocalCuddle();
  } else {
    const anchor = !cancelled && moved && edgeDrop(e.clientX, e.clientY, window.innerWidth, window.innerHeight, ppu);
    if (anchor) {
      assignNest(anchor);
      window.pet?.saveNest?.(anchor);
    }
    brain.drop();
  }
  setInteractive(!cancelled && catHit(e.clientX, e.clientY));
}

window.addEventListener('pointerup', (e) => endGrab(e));
window.addEventListener('pointercancel', (e) => endGrab(e, true));
window.addEventListener('lostpointercapture', (e) => {
  if (!grab || grab.id !== e.pointerId) return;
  // Chromium can briefly release capture even while the left button remains held.
  // The full-screen canvas still receives pointer moves. Cancel if the press is gone
  // (or on blur/cancel), and never turn an interrupted press into a social action.
  if (e.buttons & 1) {
    grab.captureInterrupted = true;
    return;
  }
  endGrab(e, true);
});
window.addEventListener('blur', (e) => endGrab(e, true));

window.addEventListener('contextmenu', (e) => {
  if (signalMenu.contains(e.target)) { e.preventDefault(); return; }
  if (grab || !desktopPaired || !cat.ready || !catHit(e.clientX, e.clientY)) return;
  e.preventDefault();
  const position = worldToScreen(cat.root.position.x, cat.root.position.y + 0.62);
  signalMenu.open({ width: window.innerWidth, height: window.innerHeight }, {
    x: position.x, left: position.x - 0.60 * ppu, right: position.x + 0.60 * ppu,
    top: position.y - 0.66 * ppu, bottom: position.y + 0.66 * ppu,
  });
  setInteractive(true);
});
function dismissSignalMenu() {
  if (!signalMenu.isOpen()) return;
  signalMenu.close();
  setInteractive(!grab && (catHit(lastPointer.x, lastPointer.y) || phoneHit(lastPointer.x, lastPointer.y)));
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && signalMenu.isOpen()) {
    e.preventDefault();
    dismissSignalMenu();
  }
});
window.addEventListener('blur', dismissSignalMenu);
window.addEventListener('resize', dismissSignalMenu);

window.addEventListener('dblclick', (e) => {
  if (!signalMenu.contains(e.target) && !phoneHit(e.clientX, e.clientY) && catHit(e.clientX, e.clientY)) brain.cuddle();
});

// 鼠标离开窗口时兜底恢复穿透
window.addEventListener('pointerleave', () => {
  nestPreview.hide();
  signalMenu.close();
  if (!grab) setInteractive(false);
});
setInterval(() => {
  if (!interactive) return;
  if (grab || signalMenu.isOpen() || phoneHit(lastPointer.x, lastPointer.y)) return;
  setInteractive(false);
}, 4000);

// ---------------- 与主进程通信 ----------------
// 托盘/主进程下发的命令：集中在这里，便于测试时直接调用
const incomingReceipts = new Set();
const resultLabels = {
  sending: '正在发送贴贴…', received: 'TA 已收到',
  'not-rendered': 'TA 的桌宠未显示，未扣次数',
  'peer-offline': 'TA 不在线，未扣次数', 'local-offline': '本机未连上，未发送',
  limit: '免费次数已用完', busy: '上一条贴贴还在发送',
  unpaired: '还没配对', paused: '贴贴同步已暂停',
  'test-used': '本机已用过免费测试', 'peer-upgrade': '请让 TA 更新 Aria 后再测试',
  forwarded: '已转发，当前版本无法确认桌面显示', unconfirmed: '未确认送达，请查看剩余次数',
};
let resultUntil = 0;
function showTouchResult(value) {
  const bubble = document.getElementById('touch-result');
  if (!bubble || !resultLabels[value?.status]) return;
  const signal = signalLabels.get(value.signal);
  bubble.textContent = value.test && value.status === 'received'
    ? '测试成功，未扣次数'
    : signal && value.status === 'sending'
      ? `正在发送「${signal.tag}」…`
      : signal && value.status === 'received'
        ? `TA 已收到「${signal.tag}」`
        : signal && value.status === 'peer-upgrade'
          ? 'TA 需要更新 Aria 才能收到暗号'
          : resultLabels[value.status];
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
function tickTouchSignal() {
  const label = document.getElementById('touch-signal');
  if (!label) return;
  const kind = brain.cuddleSignal;
  const signal = signalLabels.get(kind);
  if (brain.state !== 'cuddle' || !signal || !cat.ready || !cat.root.visible) {
    label.hidden = true;
    return;
  }
  // Position from the actual rendered cat; mirror to the other side near the edge.
  const pos = worldToScreen(cat.root.position.x, cat.root.position.y + 1.30);
  if (label.dataset.signal !== kind) {
    label.dataset.signal = kind;
    label.textContent = signal.art;
  }
  label.hidden = false;
  const side = pos.x + label.offsetWidth + 38 < window.innerWidth ? pos.x + 36 : pos.x - label.offsetWidth - 36;
  label.style.left = Math.max(7, side) + 'px';
  label.style.top = Math.max(7, pos.y - label.offsetHeight / 2) + 'px';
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
      if (typeof value?.id === 'string') {
        if (document.visibilityState !== 'visible' || cat.loadError || !cat.root.visible || grab || incomingReceipts.size) {
          window.pet?.confirmCuddleRender?.(value.id, false);
          break;
        }
        incomingReceipts.add(value.id);
      }
      brain.remotePet(value?.signal && signalLabels.has(value.signal) ? value.signal : null);
      break;
    case 'desktop-invite-state':
      setDesktopInviteState(value);
      if (!desktopPaired) dismissSignalMenu();
      break;
    case 'desktop-nest-reset':
      assignNest(null);
      if (!grab && brain.y > 0) brain.drop();
      break;
    case 'cuddle-result':
      desktopPairControls.onResult(value);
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
    if (settings.nest && !grab) assignNest(settings.nest, true);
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
  keepNearNest(dt);
  cat.applyPose(dt, t);
  if (nestAt) {
    const offset = cat.root.position.x - nestAt.x;
    const lift = Math.max(0, cat.root.position.y);
    const contact = grab ? 0 : Math.max(0, 1 - lift * 4) * Math.max(0, 1 - Math.abs(offset) / .76);
    nestContact.style.setProperty('--contact-opacity', contact.toFixed(2));
    nestContact.style.setProperty('--contact-x', Math.round(ppu * offset * 1.7) + 'px');
  }

  if (brain.silent !== lastSilent) {
    lastSilent = brain.silent;
    window.pet?.setOpacity?.(brain.silent ? 0.55 : 1);
  }

  renderer.render(scene, camera);
  if (incomingReceipts.size) {
    const visible = document.visibilityState === 'visible' && cat.root.visible && !renderer.getContext().isContextLost();
    const failed = !visible || brain.state !== 'cuddle' || !!cat.loadError || !!grab;
    const rendered = !failed && cat.ready && !!cat.quad.material.map;
    if (failed || rendered) {
      for (const id of incomingReceipts) window.pet?.confirmCuddleRender?.(id, rendered);
      incomingReceipts.clear();
    }
  }
  tickTouchResult();
  tickTouchSignal();
  tickDesktopPhone();
  requestAnimationFrame(frame);
}

const lastPointer = { x: 0, y: 0 };
window.addEventListener('pointermove', (e) => {
  lastPointer.x = e.clientX;
  lastPointer.y = e.clientY;
});

boot();
window.pet?.getDesktopInviteState?.().then(value => {
  if (!desktopPairKnown) setDesktopInviteState(value);
}).catch(() => {});
requestAnimationFrame(frame);

// 调试入口（F12 控制台可用）
window.__pet = { brain, cat, camera, renderer, scene, cmd: handleCommand };
