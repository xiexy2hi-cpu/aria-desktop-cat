// 图片帧播放器：用 assets/ 里的美术素材驱动桌宠外观
// 素材规格：1024x1024 透明 PNG，脚底基准线在 92%（y=940），朝左
import * as THREE from 'three';

const DIR = '../assets/';
const WORLD = 1.62;              // 整张图映射的世界尺寸
const FOOT_FROM_BOTTOM = 84 / 1024; // 脚底线距图片底部的比例
const QUAD_Y = WORLD * (0.5 - FOOT_FROM_BOTTOM);
const TEX_SIZE = 512;            // 加载后缩小，省显存（屏幕上只有 ~90px）

const SET = {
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

  const geo = new THREE.PlaneGeometry(WORLD, WORLD);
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
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.006;
  shadow.scale.set(0.95, 0.62, 1);

  const pose = {
    x: 0, y: 0, yaw: 0.3, bob: 0, squashY: 0, headYaw: 0, headPitch: 0,
    eyeOpen: 1, pupil: 1, earL: 0, earR: 0, tailCurl: 0, tailLift: 0,
  };

  const tex = {};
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
          cx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);
          const t = new THREE.CanvasTexture(cv);
          // Compute compact alpha bounds once per asset. No per-frame canvas
          // readback and no persistent alpha buffers.
          try {
            const rgba = cx.getImageData(0, 0, TEX_SIZE, TEX_SIZE).data;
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
      case 'drag':
        return 'drag_1';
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
        return SET.pet[Math.floor(t * 2.6) % 2];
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
      case 'fall':
        return 'pounce_2';
      default:
        return blinking > 0 ? 'sit_2' : 'sit_1';
    }
  }

  function isIdle(st) {
    return st !== 'drag' && st !== 'walk' && st !== 'run' && st !== 'sleep' && st !== 'nap' &&
      st !== 'eat' && st !== 'groom' && st !== 'stretch' && st !== 'pounce' && st !== 'cuddle';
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

    // 位置（x/y 由行为层给出，世界单位）
    const px = pose.x || 0;
    const py = pose.y || 0;
    root.position.set(px, py, 0);

    // 朝向：素材朝右，yaw>0（向右走）用原图，yaw<0（向左走）镜像
    const yaw = pose.yaw || 0;
    if (Math.abs(yaw) > 0.18) lastFlip = yaw < 0;
    const signal = st === 'cuddle' ? brain.cuddleSignal : null;
    const age = brain?.stateT || 0;
    const beat = (age % 0.70) / 0.70;
    const cheerHop = signal === 'cheer' && age < 2.1 && beat >= 0.15 && beat < 0.78
      ? Math.sin(Math.PI * (beat - 0.15) / 0.63) * 0.29 : 0;
    const cuddleBreath = st === 'cuddle'
      ? 1 + Math.sin(t * (signal === 'goodnight' ? 2.2 : 4.2)) * 0.012 : 1;
    quad.scale.set(lastFlip ? -cuddleBreath : cuddleBreath, cuddleBreath, 1);
    const liftRoll = st === 'drag' ? (pose.bodyRoll || 0) : 0;
    const pivot = WORLD * 0.28; // Upper-body grab pivot, not the image center.
    quad.rotation.z = liftRoll;
    quad.position.x = Math.sin(liftRoll) * pivot;
    quad.position.y = QUAD_Y + pivot * (1 - Math.cos(liftRoll)) + cheerHop +
      (st === 'cuddle' ? Math.sin(t * 4.2) * 0.006 : 0);

    // 影子
    const wide = st === 'sleep' || st === 'nap' || st === 'eat' || st === 'pounce' || st === 'stretch';
    const bs = wide ? 1.22 : 1.0;
    shadow.position.set(px, py + 0.006, 0);
    const lift = Math.max(0, py);
    shadow.material.opacity = 0.3 / (1 + lift * 1.6);
    const sc = 1 / (1 + lift * 0.35);
    shadow.scale.set(0.95 * bs * sc, 0.62 * bs * sc, 1);
    shadow.visible = py < 2.2;
  }

  return {
    root,
    shadow,
    quad,
    pose,
    applyPose,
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
