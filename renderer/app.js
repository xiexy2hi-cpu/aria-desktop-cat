import { placeBubbles } from './bubble-layout.mjs';
import { makeDesktopPairControls } from './desktop-pair.mjs';
import { placeDesktopPhone } from './phone-layout.mjs';
import * as THREE from 'three';
import { createFramesCat } from './catFrames.js';
import { createClicks } from './clicks.js';
import { gesture } from './strokes.js';
import { PetBrain } from './behavior.js';
import { Sound } from './audio.js';
import { nestDrop, nestWorld } from './nest.mjs';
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
brain.onSound = (k) => { if (!brain.silent) sound.play(k); };

// ---------------- 布局 ----------------
const PPU_BASE = 66;
let ppu = PPU_BASE;
let scaleSetting = 1;
let interactive = false;
let silentNow = false;
let nestAnchor = null;
let nestAt = null;
let nestOccupied = false;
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
  brain.setNestHome(nestOccupied ? nestAt?.x ?? null : null);
  // Give the raised bed's front wall room below the cat's feet at the taskbar.
  const lift = nestLift(nestAt, innerHeight, ppu);
  petLayer.position.y = nestOccupied ? lift : 0;
  const point = nestAt && worldToScreen(nestAt.x, lift - petLayer.position.y);
  paintNest(nestPad, nestAt, point, ppu);
  paintNest(nestFront, nestAt, point, ppu);
}

function assignNest(anchor, initial = false, occupied = Boolean(anchor)) {
  const worldY = brain.y + petLayer.position.y;
  nestAnchor = anchor;
  nestOccupied = occupied;
  layoutNest();
  if (nestOccupied && nestAt) brain.x = nestAt.x;
  brain.y = initial ? 0 : Math.max(0, worldY - petLayer.position.y);
  brain.pose.x = brain.x;
  brain.pose.y = brain.y;
}

function worldToScreen(x, y) {
  const v = new THREE.Vector3(x, y + petLayer.position.y, 0).project(camera);
  return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight };
}

function screenToWorld(px, py) {
  const v = new THREE.Vector3((px / window.innerWidth) * 2 - 1, -(py / window.innerHeight) * 2 + 1, 0);
  v.unproject(camera);
  return { x: v.x, y: v.y - petLayer.position.y };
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

const phone = document.getElementById('pair-phone');
const desktopPairControls = makeDesktopPairControls({ doc: document, api: window.pet, phone, onInvite: copyDesktopInvite });
const phoneSpeech = document.getElementById('pair-phone-speech');
let desktopPairKnown = false;
let desktopPaired = false;
let phoneBusy = false;
let phoneSpot = null;
let phoneLayoutKey = '';
let speechUntil = 0;
const phoneMessages = {
  copied: '邀请复制好啦！整段发给 TA，我在这儿等。',
  paired: '找到 TA 啦！',
  busy: '等我一下，邀请还没准备好。',
  'create-failed': '没能准备好邀请，等会儿再点一下。',
  'copy-failed': '没复制好，再点一下电话试试。',
};
function setDesktopInviteState(value) {
  if (typeof value?.paired !== 'boolean') return;
  if (desktopPairKnown && desktopPaired !== value.paired) phoneSpot = null;
  if (desktopPairKnown && !desktopPaired && value.paired) {
    phoneSpeechLine('找到 TA 啦！你们可以试着贴贴。', 4200, 'pair-ready');
  }
  if (!value.paired) {
    pairTestFlow = false;
    if (phoneSpeech?.dataset.kind === 'pair-ready') dismissPhoneSpeech();
  }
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
function dismissPhoneSpeech() {
  if (!phoneSpeech) return;
  phoneSpeech.hidden = true;
  phoneSpeech.textContent = '';
  delete phoneSpeech.dataset.kind;
  speechUntil = 0;
}
function phoneSpeechLine(text, duration, kind = 'note') {
  if (!phoneSpeech) return;
  phoneSpeech.dataset.deferred = 'false';
  phoneSpeech.dataset.kind = kind;
  phoneSpeech.textContent = text;
  phoneSpeech.hidden = false;
  speechUntil = performance.now() + duration;
}
function tickDesktopPhone() {
  if (!phone || !phoneSpeech) return;
  // Pairing is available on the bare desktop, before a nest is created,
  // while it is empty, and after a cat leaves it. Hide only if paired,
  // not yet known, the pet is hidden, or briefly while a drag owns input.
  phone.hidden = !desktopPairKnown || desktopPaired || !!grab || !cat.root.visible;
  if (!phone.hidden) {
    const nestBox = nestAt && !nestPad.hidden ? nestPad.getBoundingClientRect() : null;
    const { offsetWidth: width, offsetHeight: height } = phone;
    const key = [innerWidth,innerHeight,ppu,width,height,nestBox?.left,nestBox?.top].join(':');
    if (key !== phoneLayoutKey) phoneSpot = null;
    phoneLayoutKey = key;
    phoneSpot = placeDesktopPhone({
      width:innerWidth, height:innerHeight, phoneWidth:width, phoneHeight:height,
      cat: renderedCatBounds(), nest:nestBox, previous:phoneSpot,
    });
    phone.style.left = phoneSpot.left + 'px';
    phone.style.top = phoneSpot.top + 'px';
  }
  desktopPairControls.update({
    phoneBox: phone.hidden ? null : phone.getBoundingClientRect(),
    catPoint: worldToScreen(cat.root.position.x, cat.root.position.y + 1.55),
    catVisible: cat.root.visible && !grab,
    width: innerWidth, height: innerHeight,
  });
  if (speechUntil && performance.now() >= speechUntil) {
    dismissPhoneSpeech();
  }
}

phone?.addEventListener('click', () => {
  if (phoneBusy || phone.hidden || grab) return;
  dismissSignalMenu();
  desktopPairControls.toggleMenu();
  refreshPointerInteraction();
});
async function copyDesktopInvite() {
  if (phoneBusy || phone.hidden || grab || !window.pet?.copyDesktopInvite) return;
  phoneBusy = true;
  phone.disabled = true;
  phoneSpeechLine('我来写一份贴贴邀请…', 12_000);
  try {
    const result = await window.pet.copyDesktopInvite();
    if (!desktopPaired) {
      phoneSpeechLine(phoneMessages[result?.status] || phoneMessages['create-failed'], 5500);
    }
    if (result?.status === 'paired') setDesktopInviteState({ paired: true });
  } catch {
    if (!desktopPaired) phoneSpeechLine(phoneMessages['create-failed'], 3800);
  } finally {
    phoneBusy = false;
    phone.disabled = false;
  }
}

function setInteractive(v) {
  if (v === interactive) return;
  interactive = v;
  window.pet?.setInteractive(v);
}

const signalMenu = makeSignalMenu(document, (signal) => {
  if (desktopPaired) window.pet?.sendCuddleSignal?.(signal);
  refreshPointerInteraction();
}, () => {
  refreshPointerInteraction();
  window.pet?.openDesktopSettings?.();
});

// ---------------- 输入 ----------------
let grab = null;
const DRAG_THRESHOLD = 6;
const lastPointer = { x: -1, y: -1, inside: false };
let pointerRevision = 0;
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
  // Only an intentional double click sends a remote signal. Local petting never spends quota.
  if (action === 'double' && tap.trusted) sendLocalCuddle();
});

function moveGrab(e, showPreview = true) {
  if (!grab.moved && !grab.timer && !grab.stroked && Math.hypot(e.clientX - grab.px, e.clientY - grab.py) < DRAG_THRESHOLD) return;
  if (!grab.moved) {
    const action = grab.force || brain.y > 0 ? 'drag' : grab.classify(e.clientX, e.clientY, e.timeStamp);
    if (action === 'pending' && showPreview) {
      if (!grab.timer) grab.timer = setTimeout(() => {
        grab.force = true;
        moveGrab({clientX:lastPointer.x,clientY:lastPointer.y});
      }, 220);
      return;
    }
    clearTimeout(grab.timer);
    if (action === 'stroke' || action === 'stroking') {
      clicks.cancel();
      // Windows can transiently lose capture while held movements still
      // reach the canvas. Allow that deliberate reversal as local feedback;
      // a lost/cancelled release must not turn into a stroke or remote tap.
      const heldAfterCaptureLoss = showPreview && !!(e.buttons & 1);
      if (action === 'stroke' && (!grab.captureInterrupted || heldAfterCaptureLoss)) {
        brain.touch(grab.zone);
      }
      grab.stroked = true;
      return;
    }
    clicks.cancel();
    brain.beginDrag();
    grab.moved = true;
  }
  const w = screenToWorld(e.clientX, e.clientY);
  brain.setDragTarget(w.x + grab.offsetX, w.y + grab.offsetY);
  if (showPreview) nestPreview.move(e.clientX, e.clientY, innerWidth, innerHeight, ppu, brain.bounds);
}

function rememberPointer(e) {
  if (!Number.isFinite(e.clientX) || !Number.isFinite(e.clientY)) return;
  lastPointer.x = e.clientX;
  lastPointer.y = e.clientY;
  lastPointer.inside = e.clientX >= 0 && e.clientY >= 0 &&
    e.clientX < innerWidth && e.clientY < innerHeight;
  pointerRevision++;
}

function refreshPointerInteraction() {
  if (grab) { setInteractive(true); return; }
  if (!lastPointer.inside) { signalMenu.close(); setInteractive(false); return; }
  const {x, y} = lastPointer;
  if (signalMenu.isOpen() && !signalMenu.inZone(x, y)) signalMenu.close();
  setInteractive(signalMenu.isOpen() || catHit(x, y) || phoneHit(x, y));
}

window.addEventListener('pointermove', (e) => {
  if (grab && grab.id !== e.pointerId) return;
  rememberPointer(e);
  if (grab) {
    if (typeof e.buttons === 'number' && !(e.buttons & 1)) {
      endGrab(e, true);
      return;
    }
    moveGrab(e);
    setInteractive(true);
    return;
  }
  desktopPairControls.pointerMoved(e.clientX,e.clientY,e.target);
  if (desktopPairControls.containsTarget(e.target)) setInteractive(true);
  else refreshPointerInteraction();
});

window.addEventListener('pointerdown', (e) => {
  rememberPointer(e);
  // Native hit testing can briefly lag a newly shown control. A delivered
  // event targeting the actual label/form is definitive, not a cat press.
  if (desktopPairControls.containsTarget(e.target)) { setInteractive(true); return; }
  if (!phoneHit(e.clientX,e.clientY)) desktopPairControls.dismiss();
  if (signalMenu.contains(e.target)) return;
  if (e.button === 0) signalMenu.close();
  if (grab || e.button !== 0 || phoneHit(e.clientX, e.clientY) || !catHit(e.clientX, e.clientY)) return;
  const w = screenToWorld(e.clientX, e.clientY);
  grab = {
    id: e.pointerId, px: e.clientX, py: e.clientY, moved: false,
    offsetX: cat.root.position.x - w.x,
    offsetY: cat.root.position.y - w.y,
  };
  grab.x = e.clientX;
  grab.y = e.clientY;
  grab.time = e.timeStamp;
  grab.zone = hitZone(grab.x, grab.y);
  grab.classify = gesture(grab, scaleSetting);
  clicks.down(grab);
  brain.earTime = 0.42;
  setInteractive(true);
  try {
    e.target.setPointerCapture?.(e.pointerId);
  } catch {}
});

function endGrab(e, cancelled = false) {
  if (!grab || (e.pointerId != null && grab.id !== e.pointerId)) return;
  rememberPointer(e);
  if (!cancelled) moveGrab(e, false);
  nestPreview.hide();
  clearTimeout(grab.timer);
  const tap = grab;
  const { moved, captureInterrupted } = grab;
  grab = null;
  if (!cancelled && !moved && !captureInterrupted && !tap.stroked) {
    clicks.up({...tap, held:(e.timeStamp-tap.time)/1000, trusted:e.isTrusted});
  } else {
    clicks.cancel();
    if (!cancelled && moved) {
      brain.x = brain.dragTargetX;
      brain.y = brain.dragTargetY;
      const box = nestAt && nestPad.getBoundingClientRect();
      const point = { x: e.clientX, y: e.clientY };
      const placement = nestDrop(point, innerWidth, innerHeight, ppu, box);
      if (placement?.anchor) {
        assignNest(placement.anchor);
        window.pet?.saveNest?.(placement.anchor);
      } else if (placement && nestAnchor && placement.occupied !== nestOccupied) {
        assignNest(nestAnchor, false, placement.occupied);
        window.pet?.saveNest?.(nestAnchor, placement.occupied);
      }
    }
    if (nestOccupied && nestAt) brain.x = nestAt.x;
    if (brain.dragging) brain.drop();
  }
  refreshPointerInteraction();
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
  if (grab || !cat.ready || !catHit(e.clientX, e.clientY)) return;
  desktopPairControls.dismiss();
  rememberPointer(e);
  e.preventDefault();
  const bounds = renderedCatBounds();
  signalMenu.open({ width: window.innerWidth, height: window.innerHeight },
    { x: (bounds.left+bounds.right)/2, ...bounds }, { paired: desktopPaired });
  setInteractive(true);
});
function dismissSignalMenu() {
  if (!signalMenu.isOpen()) return;
  signalMenu.close();
  refreshPointerInteraction();
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && desktopPairControls.dismiss(true)) {
    e.preventDefault();
    refreshPointerInteraction();
    return;
  }
  if (e.key === 'Escape' && signalMenu.isOpen()) {
    e.preventDefault();
    dismissSignalMenu();
  }
});
window.addEventListener('blur', () => {
  // Windows can blur the transparent overlay while crossing the small gap
  // to another label. Genuine outside movement/click still dismisses it.
  if (!desktopPairControls.menuAt(lastPointer.x,lastPointer.y)) desktopPairControls.dismissMenu();
  dismissSignalMenu();
});
window.addEventListener('resize', () => { desktopPairControls.dismissMenu(); dismissSignalMenu(); });

window.addEventListener('blur', () => clicks.cancel());

// 鼠标离开窗口时兜底恢复穿透
window.addEventListener('pointerleave', (e) => {
  nestPreview.hide();
  signalMenu.close();
  // A native leave at the transparent gap is not a departure from the menu.
  // Preserve the input gate until an actual move outside the corridor.
  const withinViewport=e.clientX >= 0 && e.clientY >= 0 && e.clientX < innerWidth && e.clientY < innerHeight;
  if (desktopPairControls.menuAt(e.clientX,e.clientY,e.relatedTarget) ||
      (withinViewport && desktopPairControls.menuAt(lastPointer.x,lastPointer.y))) {
    setInteractive(true);
    return;
  }
  desktopPairControls.dismissMenu();
  lastPointer.inside = false;
  pointerRevision++;
  refreshPointerInteraction();
  if (!grab) seedPointer();
});

// ---------------- 与主进程通信 ----------------
// 托盘/主进程下发的命令：集中在这里，便于测试时直接调用
const incomingReceipts = new Set();
const resultLabels = Object.freeze({
  sending: '小猫正在带话…',
  received: 'TA 已收到',
  forwarded: '暗号寄出啦，还没收到回音。',
  unconfirmed: '还没确认送到，先看看剩余次数再试。',
  'peer-upgrade': 'TA 的小猫还没学会这个暗号，提醒 TA 更新一下吧。',
  busy: '上一条还在等回音，先等等。',
  paused: '贴贴已暂停，可在设置里打开。',
  'test-used': '这台电脑的免费试贴已用过，仍可正常贴贴。',
  'local-offline': '我这边没连上，这次没送出，连好再试。',
  'peer-offline': 'TA 的小猫不在线，这次没扣次数。',
  'not-rendered': 'TA 的小猫不方便接信，这次没扣次数。',
  limit: '免费贴贴次数用完啦，去设置里解锁吧。',
  unpaired: '还没配对，先请一只小猫来作伴吧。',
});
let resultUntil = 0;
// Preserve pairing information during the same explicit free trial, not unrelated signals.
let pairTestFlow = false;
function showTouchResult(value) {
  const bubble = document.getElementById('touch-result');
  if (!bubble) return;
  const status = value?.status;
  const label = Object.hasOwn(resultLabels, status) ? resultLabels[status] : null;
  if (!label) {
    bubble.hidden = true;
    bubble.textContent = '';
    delete bubble.dataset.kind;
    resultUntil = 0;
    return;
  }
  const signal = signalLabels.get(value?.signal);
  const result = status === 'received'
    ? value.test ? '试着贴贴，成功啦！这次没扣次数。' : signal ? `TA 已收到「${signal.tag}」` : label
    : label;
  const pairNotice = value.test === true && phoneSpeech?.dataset.kind === 'pair-ready'
    && !phoneSpeech.hidden && speechUntil > 0;
  const samePairFlow = value.test === true && status !== 'unpaired' && (pairNotice || pairTestFlow);
  if (value.test === true) {
    pairTestFlow = samePairFlow && status === 'sending';
    if (pairNotice) dismissPhoneSpeech();
  }
  // The old invitation prompt is no longer actionable; a single bubble now
  // tells both facts and replaces progress with its confirmed outcome.
  bubble.textContent = samePairFlow ? `找到 TA 啦！${result}` : result;
  bubble.dataset.deferred = 'false';
  bubble.dataset.kind = status;
  bubble.hidden = false;
  resultUntil = performance.now() + (status === 'sending' ? 8100
    : Math.max(3000, Math.min(5000, bubble.textContent.length * 140)));
}
function tickTouchResult() {
  if (!resultUntil) return;
  const bubble = document.getElementById('touch-result');
  if (performance.now() >= resultUntil || !cat.root.visible) {
    bubble.hidden = true;
    resultUntil = 0;
    return;
  }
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
  if (label.dataset.signal !== kind) {
    label.dataset.signal = kind;
    label.textContent = signal.art;
  }
  label.hidden = false;
}
// Project the actual animated sprite, including drag rotation and cheer hop.
function renderedCatBounds() {
  const quad = cat.quad;
  const halfW = quad.geometry.parameters.width / 2;
  const halfH = quad.geometry.parameters.height / 2;
  const points = [];
  for (const x of [-halfW, halfW]) for (const y of [-halfH, halfH]) {
    const v = new THREE.Vector3(x, y, 0).applyMatrix4(quad.matrixWorld).project(camera);
    points.push({x:(v.x+1)*innerWidth/2, y:(1-v.y)*innerHeight/2});
  }
  return { left:Math.min(...points.map(p=>p.x)), right:Math.max(...points.map(p=>p.x)),
    top:Math.min(...points.map(p=>p.y)), bottom:Math.max(...points.map(p=>p.y)) };
}
let lastBubbleLayout = 0;
function tickBubbleLayout() {
  const now = performance.now();
  const elapsed = lastBubbleLayout ? now - lastBubbleLayout : 0;
  lastBubbleLayout = now;
  const result = document.getElementById('touch-result');
  const signal = document.getElementById('touch-signal');
  // Keep the reading time when a crowded viewport temporarily defers a notice.
  if (resultUntil && result.dataset.deferred === 'true') resultUntil += elapsed;
  if (speechUntil && phoneSpeech.dataset.deferred === 'true') speechUntil += elapsed;
  tickTouchResult();
  tickTouchSignal();
  tickDesktopPhone();
  const overlays = [result, phoneSpeech, signal].filter(el=>el && !el.hidden);
  if (!overlays.length) return;
  const bounds = renderedCatBounds();
  const blockers = [...document.querySelectorAll(
    '#desktop-nest,#nest-front,#desktop-nest-preview,#pair-phone,#desktop-pair-controls > *,#cat-signal-menu'
  )].filter(el=>!el.hidden && el.offsetWidth && el.offsetHeight).map(el=>el.getBoundingClientRect());
  const positions = placeBubbles({width:innerWidth,height:innerHeight}, bounds, blockers,
    overlays.map(el=>({width:el.offsetWidth,height:el.offsetHeight})));
  overlays.forEach((el,i)=>{
    const box = positions[i];
    el.dataset.deferred = String(!box);
    if (!box) return;
    el.style.left = box.left + 'px';
    el.style.top = box.top + 'px';
    if (el === phoneSpeech || el === result) {
      // Show the small speech tail only on the nearest bubble with a clear
      // downward path toward the cat; never point at another floating card.
      const cx = (bounds.left+bounds.right)/2;
      const clearPath = ![...positions, ...blockers].some(other => other && other !== box
        && other.top >= box.bottom - 1 && other.top < bounds.top
        && other.left < cx + 5 && other.right > cx - 5);
      el.dataset.tail = clearPath && box.bottom <= bounds.top
        && box.left < cx && box.right > cx ? 'down' : 'none';
      el.style.setProperty('--tail-x', Math.max(14, Math.min(el.offsetWidth - 14,
        cx - box.left)) + 'px');
    }
  });
}
function handleCommand({ cmd, value } = {}) {
  if (['sleep','pounce','feed','cuddle','remote-cuddle','pet'].includes(cmd)) clicks.cancel();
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
    // Tray demonstrations are local; only a double click or an explicit
    // remote signal command may send to the paired device.
    case 'pet':
      brain.pet();
      break;
    case 'cuddle':
      brain.cuddle();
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
    case 'desktop-invite-state': {
      const previouslyPaired = desktopPaired;
      setDesktopInviteState(value);
      if (previouslyPaired !== desktopPaired) dismissSignalMenu();
      break;
    }
    case 'desktop-nest-reset':
      desktopPairControls.dismiss();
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
    if (settings.nest && !grab) assignNest(settings.nest, true, settings.nestOccupied !== false);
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
  if (nestAt) {
    const offset = cat.root.position.x - nestAt.x;
    const lift = Math.max(0, cat.root.position.y);
    const contact = (grab || !nestOccupied) ? 0 : Math.max(0, 1 - lift * 4) * Math.max(0, 1 - Math.abs(offset) / .76);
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
  tickBubbleLayout();
  // Re-evaluate when the cat/props move under a stationary cursor. setInteractive
  // sends IPC only on a changed boolean; no timer can disable a hovered cat.
  refreshPointerInteraction();
  requestAnimationFrame(frame);
}

// One narrow, one-shot cursor sample on launch or restoration. Don't override
// a fresher real pointer event, and don't poll the OS or IPC every frame.
function seedPointer() {
  const revision = pointerRevision;
  window.pet?.getDesktopPointer?.().then(point => {
    if (point && revision === pointerRevision && !grab) {
      rememberPointer({clientX: point.x, clientY: point.y});
      refreshPointerInteraction();
    }
  }).catch(() => {});
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') seedPointer();
  else { desktopPairControls.dismiss(); lastPointer.inside = false; pointerRevision++; dismissSignalMenu(); refreshPointerInteraction(); }
});

boot();
seedPointer();
// A transient startup IPC failure must not leave both invitation controls
// hidden forever. Never guess pairing state; a push or a successful reply wins.
async function readDesktopInviteState() {
  for (const delay of [0, 250, 750, 1500]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (desktopPairKnown || !window.pet?.getDesktopInviteState) return;
    try {
      const value = await window.pet.getDesktopInviteState();
      if (!desktopPairKnown) setDesktopInviteState(value);
      if (desktopPairKnown) return;
    } catch {}
  }
}
readDesktopInviteState();
requestAnimationFrame(frame);

// 调试入口（F12 控制台可用）
window.__pet = { brain, cat, camera, renderer, scene, cmd: handleCommand, get interactive() { return interactive; } };
