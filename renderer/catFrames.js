// 图片帧播放器：用 assets/ 里的美术素材驱动桌宠外观
// 素材规格：1024x1024 透明 PNG，脚底基准线在 92%（y=940），朝左
import * as THREE from 'three';
import { frameDrawRect } from './frame-calibration.mjs';

const DIR = '../assets/';
const WORLD = 1.62;              // 整张图映射的世界尺寸
const FOOT_FROM_BOTTOM = 84 / 1024; // 脚底线距图片底部的比例
const QUAD_Y = WORLD * (0.5 - FOOT_FROM_BOTTOM);
const TEX_SIZE = 512;            // 加载后缩小，省显存（屏幕上只有 ~90px）

const SET = {
  reactions: ['rise', 'chin', 'tail', 'sleepy', 'yawn', 'belly'],
  airborne: ['hang', 'fall', 'land'],
  idle: ['sit_1', 'sit_2'],
  drag: ['drag_1'],
  walk: ['walk_1', 'walk_2', 'walk_3', 'walk_4'],
  sleep: ['sleep_1', 'sleep_2'],
  eat: ['eat_1', 'eat_2', 'eat_3'],
  groom: ['groom_1', 'groom_2', 'groom_3'],
  stretch: ['stretch_1', 'stretch_2'],
  pet: ['pet_1', 'pet_2'],
  cuddle: ['cuddle_1', 'cuddle_2'],
  pounce: ['pounce_1', 'pounce_2', 'pounce_3'],
};
const ALL = [...new Set(Object.values(SET).flat())];

export function createFramesCat() {
  const root = new THREE.Group();

  const geo = new THREE.PlaneGeometry(WORLD, WORLD, 32, 32);
  const vertices = geo.attributes.position;
  const rest = vertices.array.slice();
  let movingDetails = false;
  let look = 0;

  // 使用原画坐标限定耳尖、尾尖和胸腹的运动范围，脚底与脸部保持固定。
  function details(t, dt) {
    const sleep = curName.startsWith('sleep_');
    const sitting = curName.startsWith('sit_');
    const ear = brain.earTime / 0.42;
    const tail = brain.tailTime / 0.8;
    const target = brain.pointerX == null ? 0 : THREE.MathUtils.clamp((brain.pointerX - brain.x) * 1.8, -1, 1);
    look = THREE.MathUtils.damp(look, target, 9, dt);
    const active = sleep || (sitting && (ear || tail || Math.abs(look) > 0.01)) || (curName === 'tail' && tail);
    if (!active && !movingDetails) return;
    vertices.array.set(rest);
    movingDetails = !!active;
    vertices.needsUpdate = true;
    if (!active) return;
    const twitch = Math.sin(ear * Math.PI) * Math.sin(ear * 4 * Math.PI);
    const flick = Math.sin(tail * Math.PI) * Math.sin(tail * 2 * Math.PI);
    for (let i = 0; i < vertices.count; i++) {
      const x = geo.attributes.uv.getX(i);
      const y = 1 - geo.attributes.uv.getY(i);
      const mask = (cx, cy, w, h) => Math.max(0, 1 - ((x-cx)/w)**2 - ((y-cy)/h)**2)**2;
      const tip = sleep ? mask(0.48, 0.31, 0.14, 0.17) : mask(0.3, 0.1, 0.17, 0.21);
      const end = sleep ? mask(0.51, 0.82, 0.13, 0.10) :
        curName === 'tail' ? mask(0.72, 0.56, 0.12, 0.21) : mask(0.72, 0.64, 0.13, 0.19);
      vertices.array[i*3] += tip * twitch * 0.052 + end * flick * 0.035;
      if (curName === 'sit_1') {
        const eyes = mask(0.47, 0.34, 0.1, 0.09) + mask(0.615, 0.34, 0.075, 0.085);
        vertices.array[i*3] += (lastFlip ? -look : look) * eyes * 0.02;
      }
      vertices.array[i*3+1] += end * flick * 0.054;
      if (sleep) vertices.array[i*3+1] += mask(0.3, 0.44, 0.26, 0.32) * Math.sin(t*1.1) * 0.027;
    }
  }
  const mat = new THREE.MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const quad = new THREE.Mesh(geo, mat);
  quad.position.y = QUAD_Y;
  root.add(quad);

  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: makeShadowTex(),
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    })
  );
  // 正面相机下使用贴地的椭圆投影，保持在猫身后方。
  shadow.position.y = 0.006;
  shadow.position.z = -0.2;
  shadow.scale.set(1.05, 0.22, 1);

  const pose = {
    x: 0, y: 0, yaw: 0.3, bob: 0, squashY: 1, dragTilt: 0, headYaw: 0, headPitch: 0,
    eyeOpen: 1, pupil: 1, earL: 0, earR: 0, tailCurl: 0, tailLift: 0,
  };

  const tex = {};
  const masks = {};
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  function hitUV(px, py, camera) {
    if (!root.visible || !masks[curName]) return null;
    pointer.set(px / innerWidth * 2 - 1, 1 - py / innerHeight * 2);
    ray.setFromCamera(pointer, camera);
    const uv = ray.intersectObject(quad, false)[0]?.uv;
    if (!uv) return null;
    const x = Math.min(TEX_SIZE - 1, Math.floor(uv.x * TEX_SIZE));
    const y = Math.min(TEX_SIZE - 1, Math.floor((1 - uv.y) * TEX_SIZE));
    const i = y * TEX_SIZE + x;
    return masks[curName][i >> 3] & (1 << (i & 7)) ? uv : null;
  }
  let brain = null;
  let ready = false;
  let curName = '';
  let lastFlip = false;
  let blinkEnabled = true;
  let blinkTimer = 0;
  let nextBlink = 2.4 + Math.random() * 3.5;
  let blinking = 0;     // 剩余眨眼时间
  let opacity = 1;
  let loadError = null;

  // ---------------- 资源加载 ----------------
  function loadOne(name) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const cv = document.createElement('canvas');
          cv.width = cv.height = TEX_SIZE;
          const cx = cv.getContext('2d');
          cx.imageSmoothingEnabled = true;
          cx.imageSmoothingQuality = 'high';
          cx.drawImage(img, ...frameDrawRect(name, TEX_SIZE));
          // Cache one bit per pixel so pointer motion never reads back the canvas.
          const rgba = cx.getImageData(0, 0, TEX_SIZE, TEX_SIZE).data;
          const mask = new Uint8Array(TEX_SIZE * TEX_SIZE / 8);
          for (let i = 0; i < TEX_SIZE * TEX_SIZE; i++) {
            if (rgba[i * 4 + 3] >= 48) mask[i >> 3] |= 1 << (i & 7);
          }
          masks[name] = mask;
          const t = new THREE.CanvasTexture(cv);
          // Compute compact alpha bounds once per asset. No per-frame canvas
          // readback and no persistent alpha buffers.
          try {

            let l = TEX_SIZE, r = -1, top = TEX_SIZE, bottom = -1;
            for (let y = 0; y < TEX_SIZE; y++) for (let x = 0; x < TEX_SIZE; x++) {
              if (rgba[(y * TEX_SIZE + x) * 4 + 3] < 64) continue;
              l = Math.min(l, x); r = Math.max(r, x);
              top = Math.min(top, y); bottom = Math.max(bottom, y);
            }
            if (r >= l && bottom >= top) t.userData.hitBounds = {
              left: l/TEX_SIZE, right: (r+1)/TEX_SIZE,
              bottom: 1-(bottom+1)/TEX_SIZE, top: 1-top/TEX_SIZE,
            };
          } catch {} // Art still loads even if alpha readback is unavailable.
          t.colorSpace = THREE.SRGBColorSpace;
          t.minFilter = THREE.LinearMipmapLinearFilter;
          t.magFilter = THREE.LinearFilter;
          t.anisotropy = 4;
          resolve(t);
        } catch (e) {
          console.warn('[frames] canvas 失败', name, e && e.message);
          resolve(null);
        }
      };
      img.onerror = () => {
        console.warn('[frames] 加载失败', name);
        resolve(null);
      };
      img.src = DIR + name + '.png';
    });
  }

  const jobs = ALL.map((n) => loadOne(n).then((t) => { if (t) tex[n] = t; }));
  Promise.all(jobs).then(() => {
    const missing = ALL.filter((n) => !tex[n]);
    if (missing.length) loadError = missing.join(',');
    ready = true;
    const first = tex['sit_1'] || tex[ALL.find((n) => tex[n])];
    if (first) {
      mat.map = first;
      mat.needsUpdate = true;
      curName = 'sit_1';
      console.log('[frames] 就绪', ALL.length - missing.length, '张', missing.length ? '缺:' + loadError : '');
    } else {
      console.error('[frames] 没有任何素材可用');
    }
  });

  function setFrame(name) {
    if (!ready || name === curName) return;
    const t = tex[name];
    if (!t) return;
    curName = name;
    mat.map = t;
  }

  // ---------------- 帧选择 ----------------
  function chooseFrame(dt, t) {
    const st = brain ? brain.state : 'sit';
    const plan = brain && brain.pouncePlan;

    switch (st) {
      case 'rise':
      case 'chin':
      case 'tail':
      case 'belly': return st;
      case 'watch': return 'sit_1';
      case 'annoyed': return 'sleepy';
      case 'doze': return brain.stateT < 1 ? 'sleepy' : 'rise';
      case 'wake':
        if (brain.stateT < 0.25) return 'sleep_1';
        if (brain.stateT < 0.56 || brain.stateT > 1.38) return 'sleepy';
        return 'yawn';
      case 'walk':
        return SET.walk[Math.floor(t * 4.4) % 4];
      case 'run':
        return SET.walk[Math.floor(t * 8.6) % 4];
      case 'sleep':
      case 'nap':
        return Math.sin(t * 1.1) > 0 ? 'sleep_2' : 'sleep_1';
      case 'eat':
        return SET.eat[Math.floor(t * 2.0) % 3];
      case 'groom':
        return SET.groom[Math.floor(t * 1.5) % 3];
      case 'pet':
        return SET.pet[Math.floor(brain.stateT * 2.6) % 2];
      case 'cuddle': {
        const age = brain?.stateT ?? t;
        if (brain.cuddleSignal === 'cheer') {
          if (age >= 2.1) return 'sit_1';
          const beat = (age % 0.70) / 0.70;
          return beat < 0.15 ? 'pounce_1' : beat < 0.78 ? 'pounce_2' : 'pounce_3';
        }
        if (brain.cuddleSignal === 'goodnight') {
          if (age < 0.75) return age < 0.35 ? 'stretch_1' : 'stretch_2';
          return SET.sleep[Math.floor((age - 0.75) * 2) % SET.sleep.length];
        }
        return SET.cuddle[Math.floor(age * 1.25) % SET.cuddle.length];
      }
      case 'stretch': {
        const k = brain && brain.duration > 0 ? brain.stateT / brain.duration : 0.5;
        return k < 0.45 ? 'stretch_1' : 'stretch_2';
      }
      case 'pounce': {
        const ph = plan ? plan.phase : null;
        if (ph === 'jump') return 'pounce_2';
        if (ph === 'land' || ph === 'react') return 'pounce_3';
        return 'pounce_1';
      }
      case 'drag':
        return 'hang';
      case 'fall':
        return 'fall';
      case 'land':
        return 'land';
      default:
        return blinking > 0 ? 'sit_2' : 'sit_1';
    }
  }

  function isIdle(st) {
    return st !== 'walk' && st !== 'run' && st !== 'sleep' && st !== 'nap' &&
      st !== 'eat' && st !== 'groom' && st !== 'stretch' && st !== 'pounce' && st !== 'cuddle' &&
      st !== 'drag' && st !== 'fall';
  }

  function applyPose(dt, t) {
    const st = brain ? brain.state : 'sit';

    // 眨眼（只在待机时）
    if (!ready) return;
    if (blinkEnabled && isIdle(st)) {
      blinkTimer += dt;
      if (blinking > 0) blinking = Math.max(0, blinking - dt);
      else if (blinkTimer > nextBlink) {
        blinkTimer = 0;
        blinking = 0.13;
        nextBlink = 2.2 + Math.random() * 4.2;
      }
    } else {
      blinking = 0;
      blinkTimer = 0;
    }

    setFrame(chooseFrame(dt, t));
    if (brain) details(t, dt);

    // 位置（x/y 由行为层给出，世界单位）
    const px = pose.x || 0;
    const py = pose.y || 0;
    root.position.set(px, py, 0);
    root.rotation.z = pose.dragTilt || 0;
    // 悬空原画身体更长，按头宽匹配其他帧。提起时让腿向下伸，肩部保持在抓取高度。
    const hang = st === 'drag' ? Math.min(1, py / 0.4) : 0;
    const size = 1 + 0.24 * hang;
    root.scale.setScalar(size);
    const pivot = 1.04 * hang;
    root.position.x += pivot * Math.sin(root.rotation.z);
    root.position.y += pivot * (1 - Math.cos(root.rotation.z)) - 0.35 * hang;

    // 朝向：素材朝右，yaw>0（向右走）用原图，yaw<0（向左走）镜像
    const yaw = pose.yaw || 0;
    if (['walk','run','pounce'].includes(st) && Math.abs(yaw) > 0.18) lastFlip = yaw < 0;
    const signal = st === 'cuddle' ? brain.cuddleSignal : null;
    const age = brain?.stateT || 0;
    const beat = (age % 0.70) / 0.70;
    const cheerHop = signal === 'cheer' && age < 2.1 && beat >= 0.15 && beat < 0.78
      ? Math.sin(Math.PI * (beat - 0.15) / 0.63) * 0.29 : 0;
    const cuddleBreath = st === 'cuddle'
      ? 1 + Math.sin(t * (signal === 'goodnight' ? 2.2 : 4.2)) * 0.012 : 1;
    const sy = pose.squashY || 1;
    const sx = cuddleBreath / Math.sqrt(sy);
    quad.scale.set(lastFlip ? -sx : sx, sy * cuddleBreath, 1);
    quad.position.y = cheerHop + QUAD_Y * sy * cuddleBreath + (st === 'cuddle' ? Math.sin(t * 4.2) * 0.006 : 0);

    // 影子
    const wide = st === 'sleep' || st === 'nap' || st === 'eat' || st === 'pounce' || st === 'stretch';
    const bs = wide ? 1.22 : 1.0;
    const lift = Math.max(0, py);
    const spread = 1 + Math.min(lift, 4) * 0.22;
    shadow.position.set(px - lift * 0.12, 0.065, -0.2);
    shadow.material.opacity = opacity * 0.7 / (1 + lift * 0.8);
    shadow.scale.set(1.05 * bs * spread, 0.22 * bs * spread, 1);
    shadow.visible = true;
  }

  return {
    root,
    shadow,
    quad,
    pose,
    applyPose,
    hitUV,
    bindBrain(b) { brain = b; },
    setBlinkEnabled(v) { blinkEnabled = v; },
    setOpacity(v) {
      opacity = v;
      mat.opacity = v;
    },
    get ready() { return ready; },
    get loadError() { return loadError; },
    debug: { tex, SET },
  };
}

let _shadowTex = null;
function makeShadowTex() {
  if (_shadowTex) return _shadowTex;
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(s / 2, s / 2, 2, s / 2, s / 2, s / 2);
  gr.addColorStop(0, 'rgba(0,0,0,0.55)');
  gr.addColorStop(0.55, 'rgba(0,0,0,0.22)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = gr;
  x.fillRect(0, 0, s, s);
  _shadowTex = new THREE.CanvasTexture(c);
  return _shadowTex;
}
