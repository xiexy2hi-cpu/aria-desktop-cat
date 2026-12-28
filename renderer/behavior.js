import * as THREE from 'three';
import { DEFAULT_POSE } from './pose.js';
import { heartTexture, signalTexture } from './textures.js';

// ---------------------------------------------------------------- 作息表
// 参考真实猫的晨昏性节律：清晨/黄昏两次活跃高峰，白天长睡，少食多餐
export const SCHEDULE = [
  { id: 'dawn', from: 5 * 60, to: 7 * 60, label: '晨间跑酷', weights: { run: 3, walk: 3, pounce: 2, sit: 1, groom: 1, eat: 1 } },
  { id: 'breakfast', from: 7 * 60, to: 9 * 60, label: '早餐 · 理毛', weights: { eat: 4, groom: 3, sit: 2, walk: 2 } },
  { id: 'forenoon', from: 9 * 60, to: 11 * 60, label: '巡视 · 扑蝶', weights: { walk: 4, sit: 3, pounce: 2, groom: 1, eat: 1 } },
  { id: 'nap', from: 11 * 60, to: 14 * 60, label: '午睡', weights: { sleep: 8, sit: 2 } },
  { id: 'afternoon', from: 14 * 60, to: 17 * 60, label: '半醒 · 扑蝶', weights: { sit: 3, walk: 3, groom: 2, pounce: 2, stretch: 1, eat: 1 } },
  { id: 'dinner', from: 17 * 60, to: 19 * 60, label: '晚餐', weights: { eat: 4, sit: 2, walk: 2, groom: 2 } },
  { id: 'dusk', from: 19 * 60, to: 21 * 60, label: '黄昏跑酷', weights: { run: 4, walk: 2, pounce: 2, sit: 1, groom: 1 } },
  { id: 'evening', from: 21 * 60, to: 23 * 60, label: '舔毛 · 陪坐', weights: { groom: 3, sit: 4, walk: 2 } },
];

const SILENT_START = 23 * 60;
const SILENT_END = 6 * 60 + 30;

export function currentProfile(mins, tonightAwake = false) {
  if (!tonightAwake && (mins >= SILENT_START || mins < SILENT_END)) {
    return { id: 'silent', label: '打烊静默', silent: true, weights: { sleep: 1 } };
  }
  if (tonightAwake && mins >= SILENT_START) {
    return SCHEDULE[SCHEDULE.length - 1];
  }
  for (const p of SCHEDULE) if (mins >= p.from && mins < p.to) return p;
  return SCHEDULE[SCHEDULE.length - 1];
}

const DURATION = {
  sit: [4, 9],
  walk: [3, 6.5],
  run: [2.5, 5],
  sleep: [30, 80],
  nap: [30, 80],
  eat: [5, 8],
  groom: [4, 7],
  stretch: [1.8, 2.4],
  pounce: [4.2, 4.6],
  cuddle: [4.2, 4.2],
};

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

// ---------------------------------------------------------------- 蝴蝶
class Butterfly {
  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;
    const wingMat = new THREE.MeshBasicMaterial({ color: '#f7e3b6', side: THREE.DoubleSide });
    const edgeMat = new THREE.MeshBasicMaterial({ color: '#c9903f', side: THREE.DoubleSide });
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.bezierCurveTo(0.16, 0.22, 0.2, -0.08, 0.02, -0.14);
    shape.bezierCurveTo(0.0, -0.16, 0.0, -0.02, 0, 0);
    const wingGeo = new THREE.ShapeGeometry(shape, 12);
    this.wings = [];
    for (const s of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.scale.x = s;
      const w = new THREE.Mesh(wingGeo, wingMat);
      const e = new THREE.Mesh(wingGeo, edgeMat);
      e.scale.setScalar(1.16);
      e.position.z = -0.001;
      pivot.add(e);
      pivot.add(w);
      this.group.add(pivot);
      this.wings.push(pivot);
    }
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.12, 4, 8), new THREE.MeshBasicMaterial({ color: '#4a3b33' }));
    body.rotation.x = Math.PI / 2;
    this.group.add(body);
    this.group.position.set(0, 1.2, 0.2);
    this.baseX = 0;
    this.phase = Math.random() * 6;
    this.flee = 0;
  }

  fly(t, dt, targetX) {
    this.baseX += (targetX - this.baseX) * Math.min(1, dt * 1.4);
    this.phase += dt;
    const x = this.baseX + Math.sin(this.phase * 1.7) * 0.55;
    const y = 1.15 + Math.sin(this.phase * 2.3) * 0.22 + this.flee * 0.6;
    this.group.position.set(x, y + Math.sin(this.phase * 9) * 0.012, 0.15 + Math.sin(this.phase * 1.1) * 0.15);
    const flap = Math.sin(this.phase * 26) * 0.9;
    this.wings[0].rotation.y = 0.45 + flap;
    this.wings[1].rotation.y = -0.45 - flap;
    this.flee = Math.max(0, this.flee - dt * 1.5);
    return { x, y };
  }
}

// ---------------------------------------------------------------- 大脑
// Keep stationary expressions and interactions in the bed; no locomotion.
const TRAVEL_STATES = new Set(['walk', 'run', 'pounce']);

export class PetBrain {
  constructor(cat) {
    this.cat = cat;
    this.pose = cat.pose;
    this.state = 'sit';
    this.stateT = 0;
    this.duration = 5;
    this.x = 0;
    this.dir = 1;
    this.vy = 0;
    this.vx = 0;
    this.y = 0;
    this.bounds = 8;
    this.tonightAwake = false;
    this.silent = false;
    this.remoteWakeRemaining = 0;
    this.profile = SCHEDULE[2];
    this.pointerX = null;
    this.touchGap = Infinity;
    this.strokes = 0;
    this.earTime = 0;
    this.tailTime = 0;
    this.nextEar = rand(3, 9);
    this.nextTail = rand(4, 11);
    this.dragging = false;
    this.nestHomeX = null;
    this.dragTargetX = 0;
    this.dragTargetY = 0;
    this.dragAngle = 0;
    this.dragAngularVelocity = 0;
    this.dragStretch = 0;
    this.fx = new THREE.Group();
    this.butterfly = new Butterfly();
    this.fx.add(this.butterfly.group);
    this.hearts = [];
    this.food = [];
    this.onSound = null;
    this.onButterfly = null;
    this.pouncePlan = null;
    this._makeFood();
  }

  _makeFood() {
    const geo = new THREE.SphereGeometry(0.035, 10, 8);
    const mat = new THREE.MeshToonMaterial({ color: '#b07a4a' });
    for (let i = 0; i < 7; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.visible = false;
      this.fx.add(m);
      this.food.push(m);
    }
  }

  setBounds(halfWidth) {
    this.bounds = Math.max(1.5, halfWidth - 1.1);
    this.x = Math.min(this.bounds, Math.max(-this.bounds, this.x));
  }

  pick(now, force) {
    this.profile = currentProfile(now.getHours() * 60 + now.getMinutes(), this.tonightAwake);
    if (this.profile.silent) {
      this.setState('sleep', 1e6);
      return;
    }
    const weights = { ...this.profile.weights };
    if (force) return this.setState(force);
    if (this.nestHomeX !== null) {
      for (const state of TRAVEL_STATES) delete weights[state];
    }
    // 避免连续两次同样的小动作
    if (weights[this.state] && Object.keys(weights).length > 1) weights[this.state] *= 0.25;
    let total = 0;
    for (const k in weights) total += weights[k];
    let r = Math.random() * total;
    let pick = Object.keys(weights)[0];
    for (const k in weights) {
      r -= weights[k];
      if (r <= 0) {
        pick = k;
        break;
      }
    }
    if (pick === 'sleep') this.setState('doze', 1.4);
    else this.setState(pick);
  }

  finishAction(now) {
    switch (this.state) {
      case 'doze': return this.setState('sleep');
      case 'sleep':
      case 'nap': return this.setState('wake', 1.65);
      case 'wake': return this.setState('stretch');
      case 'eat': return this.setState('groom', rand(3, 5));
      case 'pounce':
        if (!this.pouncePlan?.success) return this.setState('watch', 1.3);
        return this.setState('groom', 2.2);
      case 'watch': return this.setState('groom', 2);
      case 'land': return this.setState('rise', 0.15);
      case 'belly': return this.setState('rise', 0.24);
      case 'groom':
      case 'stretch':
      case 'rise':
      case 'chin':
      case 'pet':
      case 'cuddle':
      case 'tail':
      case 'annoyed': return this.setState('sit');
      default: this.pick(now);
    }
  }

  setNestHome(x) {
    this.nestHomeX = x;
    if (x !== null && TRAVEL_STATES.has(this.state)) this.setState('sit');
  }

  setState(s, dur) {
    if (this.nestHomeX !== null && TRAVEL_STATES.has(s)) s = 'sit';
    if (this.state === s && s !== 'pounce') {
      // 允许续期
    }
    this.state = s;
    this.stateT = 0;
    const d = DURATION[s] || [4, 6];
    this.duration = dur ?? rand(d[0], d[1]);
    if (s === 'pounce') this.startPounce();
    if (s !== 'pounce') this.endPounce();
    if (s === 'eat') this.spawnFood();
    if (s !== 'eat') this.hideFood();
  }

  // ---------------- 扑蝶
  startPounce() {
    const targetX = Math.max(-this.bounds, Math.min(this.bounds, this.x + rand(-1.2, 1.2)));
    this.butterfly.group.visible = true;
    this.butterfly.baseX = targetX;
    this.butterfly.flee = 0;
    const success = Math.random() < 0.3;
    this.pouncePlan = { phase: 'lock', t: 0, targetX, success, jumped: false, landed: false };
    this.onSound?.('chirp');
  }

  endPounce() {
    this.butterfly.group.visible = false;
    this.pouncePlan = null;
  }

  // ---------------- 食物
  spawnFood() {
    const dirX = Math.cos(this.cat.pose.yaw) >= 0 ? 1 : -1;
    for (let i = 0; i < this.food.length; i++) {
      const m = this.food[i];
      m.visible = true;
      m.position.set(this.x + dirX * (0.55 + (i % 3) * 0.09), 0.03, 0.55 + Math.floor(i / 3) * 0.1);
    }
    this.foodEaten = 0;
    this.foodTimer = 0;
  }

  hideFood() {
    for (const m of this.food) m.visible = false;
  }

  // ---------------- 心情
  touch(zone, held = 0) {
    if (this.state === 'sleep' || this.state === 'nap' || this.silent) {
      this.earTime = 0.42;
      return;
    }
    const rapid = this.touchGap < 0.32;
    this.rapidCount = rapid ? this.rapidCount + 1 : 1;
    this.strokes = this.touchGap < 2.5 ? this.strokes + 1 : 1;
    this.touchGap = 0;
    if (this.rapidCount >= 3) {
      this.strokes = 0;
      this.setState('annoyed', 1.25);
    } else if (zone === 'tail') {
      this.tailTime = 0.8;
      this.strokes = 0;
      this.setState('tail', 1.1);
    } else if (this.strokes >= 4) {
      this.strokes = 0;
      this.setState('belly', 3.5);
      this.onSound?.('purr');
    } else if (zone === 'chin' || held > 0.65) {
      this.setState('chin', 2.2);
      this.onSound?.('purr');
    } else this.pet();
  }

  pet() {
    this.setState('pet', 3.2);
    this.spawnHearts(5);
    this.onSound?.('purr');
  }

  cuddle(signal = null) {
    const animation = ['miss-you', 'cheer', 'goodnight'].includes(signal) ? signal : null;
    const duration = animation === 'goodnight' ? 4.8 : DURATION.cuddle[0];
    this.remoteWakeRemaining = duration;
    this.setState('cuddle', duration);
    this.cuddleSignal = animation;
    if (!animation || animation === 'miss-you') this.spawnHearts(4);
    else this.spawnSignalFx(animation);
    if (!this.silent && animation !== 'goodnight') this.onSound?.(animation === 'cheer' ? 'meow' : 'purr');
  }

  remotePet(signal = null) {
    this.cuddle(signal);
  }

  meow() {
    this.spawnHearts(2);
    this.onSound?.('meow');
  }

  spawnSignalFx(signal) {
    this.signalTextures ??= new Map();
    if (!this.signalTextures.has(signal)) this.signalTextures.set(signal, signalTexture(signal));
    const moon = signal === 'goodnight';
    const points = moon ? [[0.43, 0.66, 0.48]] : [[-0.43, 1.18, 0.24], [0.43, 1.43, 0.31], [0.58, 0.92, 0.2]];
    const side = this.x > this.bounds - 0.8 ? -1 : 1;
    for (const [dx, dy, size] of points) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.signalTextures.get(signal), transparent: true, depthWrite: false,
      }));
      s.scale.setScalar(size);
      s.position.set(this.x + dx * side, Math.max(0, this.y) + dy, 0.45);
      s.userData = { life: moon ? 3.7 : 1.35, vx: moon ? 0 : dx * 0.25, vy: moon ? 0.055 : 0.45 };
      this.fx.add(s);
      this.hearts.push(s);
    }
  }

  spawnHearts(n) {
    const tex = this._heartTex || (this._heartTex = heartTexture());
    for (let i = 0; i < n; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
      s.scale.setScalar(rand(0.16, 0.26));
      s.position.set(this.x + rand(-0.3, 0.3), this.cat.pose.y + rand(1.1, 1.5), 0.4);
      s.userData = { life: rand(0.9, 1.4), vx: rand(-0.25, 0.25), vy: rand(0.5, 0.9) };
      this.fx.add(s);
      this.hearts.push(s);
    }
  }

  // ---------------- 每帧
  update(dt, now, time) {
    this.touchGap += dt;
    this.earTime = Math.max(0, this.earTime - dt);
    this.tailTime = Math.max(0, this.tailTime - dt);
    if ((this.nextEar -= dt) <= 0) {
      this.earTime = 0.42;
      this.nextEar = rand(5, 14);
    }
    if ((this.nextTail -= dt) <= 0) {
      this.tailTime = 0.8;
      this.nextTail = rand(5, 12);
    }
    const mins = now.getHours() * 60 + now.getMinutes();
    const prof = currentProfile(mins, this.tonightAwake);
    const remoteWakeActive = this.remoteWakeRemaining > 0;
    if (prof.id !== this.profile.id) {
      this.profile = prof;
      if (prof.silent && !remoteWakeActive && !['drag', 'fall', 'land'].includes(this.state)) this.setState('sleep', 1e6);
    }
    this.silent = !!prof.silent;
    // 打烊结束后要自己醒过来（sleep 的 1e6 时长不会自然到点）
    if (!this.silent && this.state === 'sleep' && this.duration > 1000) this.setState('wake', 1.65);

    if (this.dragging) {
      this.stepDrag(dt, time);
    } else {
      if (this.nestHomeX !== null) this.x = this.nestHomeX;
      this.stateT += dt;
      if (this.stateT >= this.duration && this.state !== 'fall' && !this.silent) this.finishAction(now);
      if (this.silent && this.state === 'land' && this.stateT >= this.duration) this.setState('sleep', 1e6);
      if (this.silent && !['sleep', 'fall', 'land'].includes(this.state) && !remoteWakeActive) this.setState('sleep', 1e6);
      this.step(dt, time);
    }

    // 角度和形变在松手后继续衰减，避免姿态突然归零。
    const moving = this.dragging || this.state === 'fall';
    const angleTarget = moving ? clamp(-this.vx * 0.055 - (this.dragging ? (this.dragTargetX - this.x) * 0.18 : 0), -0.55, 0.55) : 0;
    const stretchTarget = moving ? clamp(this.vy * 0.025, -0.075, 0.095) : 0;
    const steps = Math.max(1, Math.ceil(dt * 120));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.dragAngularVelocity += (90 * (angleTarget - this.dragAngle) - 14 * this.dragAngularVelocity) * h;
      this.dragAngle += this.dragAngularVelocity * h;
      this.dragStretch += (stretchTarget - this.dragStretch) * (1 - Math.exp(-12 * h));
    }
    this.pose.dragTilt = this.dragAngle * clamp(this.y / 0.45, 0, 1);
    this.pose.squashY *= 1 + this.dragStretch;

    this.fxUpdate(dt, time);
    if (this.remoteWakeRemaining > 0) this.remoteWakeRemaining = Math.max(0, this.remoteWakeRemaining - dt);
  }

  // ---------------- 拖拽 / 下落
  beginDrag() {
    this.dragging = true;
    this.dragTargetX = this.x;
    this.dragTargetY = this.y;
    this.vx = 0;
    this.vy = 0;
    this.setState('drag');
  }

  setDragTarget(x, y) {
    this.dragTargetX = clamp(x, -this.bounds, this.bounds);
    this.dragTargetY = Math.max(0, y);
  }

  stepDrag(dt, time) {
    // 弹簧和阻尼让猫身跟随抓取点，并保留速度用于松手后的运动。
    const steps = Math.max(1, Math.ceil(dt * 120));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.vx = clamp(this.vx + (150 * (this.dragTargetX - this.x) - 21 * this.vx) * h, -14, 14);
      this.vy = clamp(this.vy + (150 * (this.dragTargetY - this.y) - 21 * this.vy) * h, -14, 14);
      this.x = clamp(this.x + this.vx * h, -this.bounds, this.bounds);
      this.y = Math.max(0, this.y + this.vy * h);
      if ((this.x <= -this.bounds && this.vx < 0) || (this.x >= this.bounds && this.vx > 0)) this.vx = 0;
      if (this.y <= 0 && this.vy < 0) this.vy = 0;
    }
    Object.assign(this.pose, DEFAULT_POSE);
    this.pose.x = this.x;
    this.pose.y = this.y;
    this.pose.bodyPitch = 0.1;
    this.pose.bodyRoll = Math.sin(time * 14) * 0.09;
    this.pose.legFL = -0.55 + Math.sin(time * 9) * 0.15;
    this.pose.legFR = -0.7 + Math.sin(time * 9 + 1) * 0.15;
    this.pose.legHL = 0.5;
    this.pose.kneeHL = -0.5;
    this.pose.legHR = 0.4;
    this.pose.kneeHR = -0.4;
    this.pose.eyeOpen = 0.55;
    this.pose.tailCurl = 0.55;
    this.pose.tailLift = 0.35;
  }

  drop() {
    this.dragging = false;
    this.vx = this.nestHomeX !== null ? 0 : clamp(this.vx, -4, 4);
    this.vy = clamp(this.vy, -4, 4);
    this.setState('fall', 10);
  }

  stepFall(dt, time) {
    this.x = clamp(this.x + this.vx * dt, -this.bounds, this.bounds);
    this.vx *= Math.exp(-0.8 * dt);
    if (Math.abs(this.x) >= this.bounds) this.vx = 0;
    this.vy -= 13 * dt;
    this.y += this.vy * dt;
    if (this.y <= 0) {
      this.y = 0;
      this.impact = clamp(-this.vy / 8, 0, 1);
      if (this.vy < -1.5 && !this.silent) this.onSound?.('thud');
      this.vx = 0;
      this.vy = 0;
      if (this.impact > 0.12) this.setState('land', 0.16 + this.impact * 0.12);
      else this.setState('sit');
      this.pose.x = this.x;
      this.pose.y = 0;
      return;
    }
    Object.assign(this.pose, DEFAULT_POSE);
    this.pose.x = this.x;
    this.pose.y = this.y;
    this.pose.bodyPitch = -0.1;
    this.pose.legFL = -0.5;
    this.pose.legFR = -0.5;
    this.pose.legHL = 0.7;
    this.pose.legHR = 0.7;
    this.pose.eyeOpen = 0.8;
  }

  // ---------------- 行为分派
  step(dt, time) {
    const P = this.pose;
    Object.assign(P, DEFAULT_POSE);
    P.x = this.x;
    P.y = this.y;

    const gaze = this.gazePose();

    switch (this.state) {
      case 'sit':
        this.poseSit(P, time, gaze);
        P.squashY = 1 + Math.sin(time * 1.8) * 0.009;
        break;
      case 'rise':
        P.squashY = 0.94 + 0.13 * this.stateT / this.duration;
        break;
      case 'chin':
      case 'belly':
      case 'wake':
        P.squashY = 1 + 0.026 * Math.sin(this.stateT * 4);
        break;
      case 'annoyed':
        P.squashY = 1 - 0.09 * Math.exp(-this.stateT * 6);
        P.x -= this.dir * 0.14 * Math.sin(Math.PI * this.stateT / this.duration);
        break;
      case 'walk':
        this.poseWalk(P, dt, time, 1, gaze);
        break;
      case 'run':
        this.poseWalk(P, dt, time, 1.9, gaze);
        break;
      case 'sleep':
      case 'nap':
        this.poseSleep(P, time);
        break;
      case 'eat':
        this.poseEat(P, dt, time);
        break;
      case 'groom':
        this.poseGroom(P, time, gaze);
        break;
      case 'stretch':
        this.poseStretch(P, time);
        break;
      case 'pounce':
        this.posePounce(P, dt, time);
        break;
      case 'pet':
        this.posePet(P, time);
        break;
      case 'cuddle':
        this.poseSit(P, time, gaze);
        break;
      case 'fall':
        this.stepFall(dt, time);
        break;
      case 'land': {
        const u = this.stateT / this.duration;
        P.squashY = 1 - this.impact * 0.11 * Math.sin(2 * Math.PI * u) * (1 - u) + 0.09 * u * u;
        break;
      }
      default:
        this.poseSit(P, time, gaze);
    }
  }

  gazePose() {
    if (this.pointerX == null) return { yaw: 0, pitch: 0 };
    const d = this.pointerX - this.x;
    return { yaw: Math.max(-0.55, Math.min(0.55, d * 0.12)), pitch: 0.02 };
  }

  faceToward(dir) {
    // 行走朝向前进方向，但头回望镜头
    return dir > 0 ? 1.0 : -1.0;
  }

  poseSit(P, time, gaze) {
    const t = time;
    P.yaw = 0.3 + Math.sin(t * 0.35) * 0.12;
    P.headYaw = gaze.yaw;
    P.headRoll = Math.sin(t * 0.5) * 0.05;
    P.bodyPitch = -0.14;
    P.bob = -0.05 + Math.sin(t * 1.8) * 0.006;
    P.legFL = -0.08;
    P.legFR = -0.08;
    P.legHL = 1.15;
    P.kneeHL = -1.35;
    P.legHR = 1.15;
    P.kneeHR = -1.35;
    P.tailCurl = 1.05;
    P.tailWrap = 0.55;
    P.eyeOpen = 1;
  }

  poseWalk(P, dt, time, speedMul, gaze) {
    const speed = 0.9 * speedMul;
    this.x += this.dir * speed * dt;
    if (this.x > this.bounds) {
      this.x = this.bounds;
      this.dir = -1;
    } else if (this.x < -this.bounds) {
      this.x = -this.bounds;
      this.dir = 1;
    }
    const ph = time * (7.5 * speedMul);
    P.x = this.x;
    P.yaw = this.faceToward(this.dir) * 0.98;
    P.headYaw = -P.yaw * 0.72 + gaze.yaw * 0.4;
    P.bodyPitch = 0.03 * speedMul;
    P.bob = Math.abs(Math.sin(ph)) * 0.028 * speedMul - 0.015;
    P.legFL = Math.sin(ph) * 0.55;
    P.kneeFL = Math.max(0, -Math.sin(ph)) * 0.55;
    P.legFR = Math.sin(ph + Math.PI) * 0.55;
    P.kneeFR = Math.max(0, -Math.sin(ph + Math.PI)) * 0.55;
    P.legHL = Math.sin(ph + Math.PI * 0.95) * 0.45;
    P.kneeHL = Math.max(0, Math.sin(ph + Math.PI * 0.95)) * 0.4;
    P.legHR = Math.sin(ph + Math.PI * 1.95) * 0.45;
    P.kneeHR = Math.max(0, Math.sin(ph + Math.PI * 1.95)) * 0.4;
    P.tailCurl = 0.85;
    P.tailWrap = 0.1;
    P.headPitch = 0.03;
  }

  poseSleep(P, time) {
    const breath = Math.sin(time * 1.1) * 0.5 + 0.5;
    // 侧躺/趴睡的"面包"造型：身体侧过来，头低下去枕在前爪上
    P.yaw = 1.12;
    P.headPitch = 0.3;
    P.headRoll = 0.45;
    P.headYaw = -0.32;
    P.bodyPitch = 0.02;
    P.bob = -0.17 + breath * 0.012;
    P.squashY = 0.94 + breath * 0.02;
    P.legFL = 1.35;
    P.kneeFL = -1.55;
    P.legFR = 1.3;
    P.kneeFR = -1.5;
    P.legHL = 1.2;
    P.kneeHL = -1.4;
    P.legHR = 1.2;
    P.kneeHR = -1.4;
    P.tailCurl = 1.3;
    P.tailWrap = 1.15;
    P.eyeOpen = 0.04;
    P.earL = -0.12;
    P.earR = -0.12;
  }

  poseEat(P, dt, time) {
    P.yaw = 0.22;
    P.bodyPitch = 0.16;
    P.bob = -0.05;
    P.headPitch = 0.6 + Math.sin(time * 7) * 0.08;
    P.headYaw = 0.05;
    P.legFL = 0.05;
    P.legFR = 0.05;
    P.legHL = 1.0;
    P.kneeHL = -1.1;
    P.legHR = 1.0;
    P.kneeHR = -1.1;
    P.tailCurl = 0.75;
    P.tailWrap = 0.55;

    // 一口一口吃掉碗里的饭
    this.foodTimer = (this.foodTimer || 0) + dt;
    if (this.foodTimer > 0.55) {
      this.foodTimer = 0;
      const left = this.food.filter((m) => m.visible);
      if (left.length) {
        left[left.length - 1].visible = false;
        this.onSound?.('crunch');
      }
    }
  }

  poseGroom(P, time, gaze) {
    const licking = Math.sin(time * 5.5) * 0.5 + 0.5;
    P.yaw = -0.18;
    P.bodyPitch = -0.12;
    P.headPitch = 0.42 + licking * 0.14;
    P.headYaw = -0.3;
    P.headRoll = 0.12;
    P.legFL = -0.05;
    P.legFR = -1.45 - licking * 0.12;
    P.kneeFR = 1.75;
    P.legHL = 1.2;
    P.kneeHL = -1.35;
    P.legHR = 1.2;
    P.kneeHR = -1.35;
    P.tailCurl = 0.8;
    P.tailWrap = 0.55;
    P.eyeOpen = 0.35;
  }

  poseStretch(P, time) {
    const k = Math.sin((this.stateT / this.duration) * Math.PI);
    P.yaw = 0.28;
    P.bodyPitch = 0.18 * k;
    P.bob = -0.12 * k;
    P.headPitch = -0.3 * k;
    P.legFL = -1.0 * k;
    P.legFR = -1.0 * k;
    P.legHL = 0.25;
    P.legHR = 0.25;
    P.tailCurl = 0.55;
    P.tailLift = 0.5 * k;
    P.eyeOpen = 0.6;
  }

  posePet(P, time) {
    P.yaw = 0.2;
    P.headPitch = -0.28;
    P.headRoll = Math.sin(time * 3) * 0.08;
    P.bodyPitch = -0.16;
    P.bob = -0.06;
    P.legFL = -0.1;
    P.legFR = -0.1;
    P.legHL = 1.1;
    P.kneeHL = -1.3;
    P.legHR = 1.1;
    P.kneeHR = -1.3;
    P.tailCurl = 1.0;
    P.tailWrap = 0.5;
    P.eyeOpen = 0.25;
  }

  posePounce(P, dt, time) {
    const plan = this.pouncePlan;
    if (!plan) {
      this.poseSit(P, time, { yaw: 0, pitch: 0 });
      return;
    }
    plan.t += dt;
    const bf = this.butterfly.fly(time, dt, plan.targetX);

    if (plan.phase === 'lock') {
      P.yaw = 0.22;
      P.headPitch = -0.2;
      P.headYaw = 0.1;
      P.eyeOpen = 1;
      P.pupil = 1.5;
      P.earL = 0.12;
      P.earR = 0.12;
      P.legHL = 0.9;
      P.kneeHL = -1.0;
      P.legHR = 0.9;
      P.kneeHR = -1.0;
      P.tailCurl = 0.9;
      if (plan.t > 0.45) {
        plan.phase = 'wiggle';
        plan.t = 0;
      }
    } else if (plan.phase === 'wiggle') {
      P.yaw = 0.3;
      P.bodyPitch = 0.22;
      P.bob = -0.12;
      P.headPitch = 0.1;
      P.headRoll = 0.05;
      P.legFL = 0.35;
      P.legFR = 0.35;
      P.legHL = 1.25;
      P.kneeHL = -1.45;
      P.legHR = 1.25;
      P.kneeHR = -1.45;
      P.bodyRoll = Math.sin(plan.t * 34) * 0.05;
      P.tailCurl = 0.8;
      P.tailWrap = 0.2;
      P.pupil = 1.6;
      if (plan.t > 0.6) {
        plan.phase = 'jump';
        plan.t = 0;
        plan.startX = this.x;
        this.onSound?.('hop');
      }
    } else if (plan.phase === 'jump') {
      const k = Math.min(1, plan.t / 0.42);
      this.x = plan.startX + (plan.targetX - plan.startX) * k;
      const jumpH = 0.62;
      this.y = Math.sin(k * Math.PI) * jumpH;
      P.x = this.x;
      P.y = this.y;
      P.yaw = plan.targetX >= plan.startX ? 0.75 : -0.75;
      P.bodyPitch = -0.2;
      P.legFL = -1.1;
      P.kneeFL = 0.4;
      P.legFR = -1.3;
      P.kneeFR = 0.5;
      P.legHL = 0.85;
      P.legHR = 0.95;
      P.tailCurl = 0.5;
      P.tailLift = 0.4;
      P.eyeOpen = 1;
      P.pupil = 1.6;
      if (plan.success) this.butterfly.flee = 0;
      else this.butterfly.flee = Math.min(1, plan.t * 4);
      if (k >= 1) {
        plan.phase = 'land';
        plan.t = 0;
        this.y = 0;
      }
    } else if (plan.phase === 'land') {
      this.y = 0;
      P.bodyPitch = -0.25;
      P.squashY = 0.82;
      P.bob = -0.12;
      P.legFL = -0.7;
      P.legFR = -0.7;
      P.headPitch = 0.25;
      P.eyeOpen = 1;
      if (plan.t > 0.28) {
        plan.phase = 'react';
        plan.t = 0;
        if (plan.success) this.onSound?.('catch');
      }
    } else if (plan.phase === 'react') {
      if (plan.success) {
        // 抓到了：低头按住，蝴蝶消失
        this.butterfly.flee = 1;
        if (plan.t > 0.3) this.butterfly.group.visible = false;
        P.yaw = 0.3;
        P.headPitch = 0.7;
        P.headYaw = 0.1;
        P.eyeOpen = 0.35;
        P.legFR = -1.1;
        P.kneeFR = 1.3;
      } else {
        // 扑空：愣住，然后假装舔爪
        this.butterfly.group.visible = plan.t < 1.4;
        P.yaw = 0.26;
        P.headPitch = plan.t < 0.5 ? 0.12 : 0.55;
        P.headYaw = 0.05;
        P.eyeOpen = plan.t < 0.5 ? 1 : 0.4;
        P.legFR = plan.t < 0.5 ? -0.2 : -1.3;
        P.kneeFR = plan.t < 0.5 ? 0 : 1.6;
      }
    }
  }

  fxUpdate(dt, time) {
    // 爱心
    for (let i = this.hearts.length - 1; i >= 0; i--) {
      const h = this.hearts[i];
      h.userData.life -= dt;
      h.position.x += h.userData.vx * dt;
      h.position.y += h.userData.vy * dt;
      h.material.opacity = Math.min(1, Math.max(0, h.userData.life));
      if (h.userData.life <= 0) {
        this.fx.remove(h);
        h.material.dispose();
        this.hearts.splice(i, 1);
      }
    }
    // 蝴蝶始终在飞（可见时）
    if (this.butterfly.group.visible && this.state !== 'pounce') {
      this.butterfly.fly(time, dt, this.butterfly.baseX);
    }
    if (this.state === 'pounce' && this.pouncePlan) {
      this.butterfly.fly(time, dt, this.pouncePlan.targetX);
    }
  }
}
