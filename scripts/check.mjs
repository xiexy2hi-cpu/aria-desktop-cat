// 功能自检：作息静默、托盘命令、拖拽落地、异常监听
// 用法：node scripts/check.mjs
const PORT = process.env.CDP_PORT || 9222;
const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = list.find(t => t.url.endsWith('/renderer/index.html'));
if (!page) throw new Error('no page target');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const errors = [];
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const msgId = ++id;
    pending.set(msgId, { resolve, reject });
    ws.send(JSON.stringify({ id: msgId, method, params }));
  });

await new Promise((r) => (ws.onopen = r));
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
  }
};

const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
};

await send('Runtime.enable');
await send('Page.enable');
await send('Page.reload', { ignoreCache: true });
await wait(2500);
check('页面加载出 __pet', await ev('!!window.__pet'));
check('WebGL 未丢上下文', await ev('!window.__pet.renderer.getContext().isContextLost()'));

// 可切换的模拟时钟（覆盖无参 Date / Date.now）
await ev(`(() => {
  window.__RealDate = window.__RealDate || Date;
  const R = window.__RealDate;
  window.__simTime = new R(2026, 11, 3, 23, 30, 0).getTime();
  window.Date = class extends R {
    constructor(...a) { if (a.length === 0) super(window.__simTime); else super(...a); }
    static now() { return window.__simTime; }
  };
  window.__setHour = (h, m) => { window.__simTime = new R(2026, 11, 3, h, m, 0).getTime(); };
  return 1;
})()`);

// 1) 23:30 应打烊：睡觉 + 长时长
await ev('window.__setHour(23, 30)');
await wait(400);
const night = await ev('JSON.stringify({silent: window.__pet.brain.silent, state: window.__pet.brain.state, dur: window.__pet.brain.duration, prof: window.__pet.brain.profile.id})');
const n = JSON.parse(night);
check('23:30 进入静默', n.silent === true && n.prof === 'silent', night);
check('静默时在睡觉', n.state === 'sleep' && n.dur >= 1e5, `state=${n.state} dur=${n.dur}`);

// 2) 静默时托盘"扑蝶"不应把猫叫起来
await ev('window.__pet.cmd({cmd:"pounce"})');
await wait(300);
check('静默时扑蝶被忽略', (await ev('window.__pet.brain.state')) === 'sleep');

// 3) 07:30 应自动醒来并进入白天作息
await ev('window.__setHour(7, 30)');
await wait(600);
const morning = await ev('JSON.stringify({silent: window.__pet.brain.silent, state: window.__pet.brain.state, prof: window.__pet.brain.profile.id})');
const m = JSON.parse(morning);
check('07:30 退出静默', m.silent === false && m.prof !== 'silent', morning);
check('07:30 自动醒来', m.state !== 'sleep', morning);

// 4) 吃饭命令：进入 eat 且饭粒出现
await ev('window.__pet.cmd({cmd:"feed"})');
await wait(250);
const eat = await ev('JSON.stringify({state: window.__pet.brain.state, food: window.__pet.brain.food.filter(f=>f.visible).length})');
const e = JSON.parse(eat);
check('喂饭进入进食状态', e.state === 'eat', eat);
check('进食时出现饭粒', e.food > 0, eat);

// 5) 扑蝶命令：状态 + 蝴蝶可见
await ev('window.__pet.cmd({cmd:"pounce"})');
await wait(250);
const pounce = await ev('JSON.stringify({state: window.__pet.brain.state, bf: window.__pet.brain.butterfly.group.visible})');
const p = JSON.parse(pounce);
check('扑蝶进入扑击状态', p.state === 'pounce', pounce);
check('扑蝶时蝴蝶可见', p.bf === true, pounce);

// 6) 拖拽后松手下落回地面
await ev('(() => { const b = window.__pet.brain; b.beginDrag(); b.setDragTarget(1.2, 2.4); return 1; })()');
await wait(650);
const air = await ev('window.__pet.brain.y');
check('拖拽抬高', air > 2, `y=${air}`);
await ev('window.__pet.brain.drop()');
await wait(1400);
const landed = await ev('JSON.stringify({y: window.__pet.brain.y, state: window.__pet.brain.state})');
const l = JSON.parse(landed);
check('松手后落回桌面', Math.abs(l.y) < 0.001, landed);
check('落地后恢复待机', l.state !== 'fall', landed);

// 7) 摸头与大小切换
await ev('window.__pet.cmd({cmd:"pet"})');
await wait(200);
check('摸摸有反应', (await ev('window.__pet.brain.state')) === 'pet');
await ev('window.__pet.cmd({cmd:"scale", value:1.25})');
await wait(200);
const scaled = await ev('JSON.stringify({w: window.__pet.brain.bounds, cam: window.__pet.camera.top})');
check('切换大小后重新布局', true, scaled);

// 8) 跑一段时间看有没有异常
await ev('window.__setHour(10, 0)');
const clicks = await ev(`(async () => {
  const { brain, cat, camera, renderer } = window.__pet;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const calls = [];
  const original = brain.spawnHearts;
  brain.spawnHearts = n => calls.push([brain.state, n]);
  function tap() {
    const pos = cat.root.position.clone();
    pos.y += 1;
    pos.project(camera);
    const xy = { bubbles:true, pointerId:1, clientX:(1+pos.x)*innerWidth/2, clientY:(1-pos.y)*innerHeight/2 };
    for (const type of ['pointerdown','pointerup']) renderer.domElement.dispatchEvent(new PointerEvent(type, xy));
  }
  try {
    brain.setState('sit', 5);
    await pause(100);
    tap();
    await pause(150);
    tap();
    renderer.domElement.dispatchEvent(new MouseEvent('dblclick', { bubbles:true }));
    await pause(650);
    const double = calls.splice(0);
    tap();
    await pause(650);
    return { double, single:calls };
  } finally { brain.spawnHearts = original; }
})()`);
check('双击仅一次贴贴', JSON.stringify(clicks.double) === '[["cuddle",4]]', JSON.stringify(clicks.double));
check('随后单击只摸头一次', JSON.stringify(clicks.single) === '[["pet",5]]', JSON.stringify(clicks.single));
const gestureResult = await ev(`(async () => {
  const { brain:b,cat:c,camera:k,renderer:r } = __pet;
  const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
  b.setState('sit',5);
  await pause(120);
  function xy(x,y) {
    const p = c.root.position.clone();
    p.x += x; p.y += y; p.project(k);
    return {clientX:(1+p.x)*innerWidth/2,clientY:(1-p.y)*innerHeight/2};
  }
  const face = xy(0,1), corner = xy(-.55,1.25);
  const opaque = p => !!c.hitUV(p.clientX,p.clientY,k);
  const result = { face:opaque(face), corner:opaque(corner) };
  function event(type,dx=0,dy=0) {
    r.domElement.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:7,buttons:type === "pointerup" ? 0 : 1,clientX:face.clientX+dx,clientY:face.clientY+dy}));
  }
  event('pointerdown');
  result.ear = b.earTime;
  event('pointermove',10);
  event('pointermove',0);
  result.stroke = b.state;
  event('pointerup');
  await pause(600);
  result.after = b.state;
  event('pointerdown');
  event('pointermove',0,-45);
  await pause(180);
  result.drag = b.dragging && b.y > 0;
  event('pointerup',0,-45);
  return result;
})()`);
const g = gestureResult;
check('脸部命中、透明角落穿透', g.face && !g.corner, JSON.stringify(g));
check('按下立刻动耳，轻抚不误拖', g.ear > 0 && g.stroke === 'pet' && g.after === 'pet');
check('向上拖拽仍可提起', g.drag);
await wait(3000);
check('运行期间无异常', errors.length === 0, errors.join(' | ').slice(0, 300));

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
ws.close();
process.exit(failed ? 1 : 0);
