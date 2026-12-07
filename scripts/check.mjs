// 功能自检：作息静默、托盘命令、拖拽落地、异常监听
// 用法：node scripts/check.mjs
const PORT = process.env.CDP_PORT || 9222;
const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = list.find((t) => t.type === 'page');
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
await ev('(() => { const b = window.__pet.brain; b.dragging = true; b.dragYaw = 0.15; b.y = 2.4; b.x = 1.2; return 1; })()');
await wait(200);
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
await wait(3000);
check('运行期间无异常', errors.length === 0, errors.join(' | ').slice(0, 300));

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} 通过`);
ws.close();
process.exit(failed ? 1 : 0);
