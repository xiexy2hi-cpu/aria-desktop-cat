const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const vm = require('node:vm');
const root = resolve(__dirname, '..');
const source = readFileSync(join(root, 'main.js'), 'utf8');
const html = readFileSync(join(root, 'renderer', 'settings.html'), 'utf8');

function settingsContext({ stored = null, packaged = true, args = ['Aria.exe'] } = {}) {
  const calls = [];
  const handlers = new Map();
  const app = {
    requestSingleInstanceLock: () => true,
    getVersion: () => '0.4.1',
    getPath: () => root,
    whenReady: () => ({ then() {} }),
    on() {},
    isPackaged: packaged,
    setLoginItemSettings(value) { calls.push(value); },
    getLoginItemSettings: () => ({ openAtLogin: calls.at(-1)?.openAtLogin === true }),
  };
  const handlersFs = {
    readFileSync() { if (stored === null) throw Error('missing'); return JSON.stringify(stored); },
    mkdirSync() {},
    writeFileSync() {},
  };
  const ctx = vm.createContext({
    console, __dirname: root, process: { argv: args, execPath: 'C:/Aria/Aria.exe' },
    require(name) {
      if (name === 'electron') return { app, ipcMain: { on() {}, handle(name, fn) { handlers.set(name, fn); } } };
      if (name === 'node:fs') return handlersFs;
      if (name === 'electron-updater') return { autoUpdater: {} };
      return require(name);
    },
  });
  vm.runInContext(source, ctx, { filename: 'main.js' });
  const run = code => vm.runInContext(code, ctx);
  return { calls, handlers, run };
}

test('new installs and existing profiles with no choice register silent login startup by default', () => {
  for (const stored of [null, {}, { scale: 1.25 }]) {
    const { run, calls } = settingsContext({ stored });
    run('loadSettings(); applyLoginItem(settings.openAtLogin)');
    assert.equal(run('settings.openAtLogin'), true);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].openAtLogin, true);
    assert.equal(calls[0].path, 'C:/Aria/Aria.exe');
    assert.equal(calls[0].args[0], '--aria-background');
    assert.equal(run('isBackgroundLaunch(["Aria.exe","--aria-background"])'), true);
  }
});

test('explicit false choice stays disabled, and user can toggle the preference', () => {
  const { run, calls, handlers } = settingsContext({ stored: { openAtLogin: false } });
  run('loadSettings(); applyLoginItem(settings.openAtLogin)');
  assert.equal(run('settings.openAtLogin'), false);
  assert.equal(calls[0].openAtLogin, false);
  handlers.get('set-setting')({}, 'openAtLogin', true);
  assert.equal(run('settings.openAtLogin'), true);
  assert.equal(calls.at(-1).openAtLogin, true);
  handlers.get('set-setting')({}, 'openAtLogin', false);
  assert.equal(calls.at(-1).openAtLogin, false);
});

test('isolated trials and development mode never write the system login item even if default enabled', () => {
  for (const config of [{ args: ['Aria.exe','--aria-pair-test'] }, { packaged: false }]) {
    const { calls, run, handlers } = settingsContext(config);
    run('loadSettings(); applyLoginItem(settings.openAtLogin)');
    assert.equal(run('settings.openAtLogin'), true);
    handlers.get('set-setting')({}, 'openAtLogin', true);
    handlers.get('set-setting')({}, 'openAtLogin', false);
    assert.equal(calls.length, 0);
  }
});

test('common settings appear before collapsed advanced sections, with accessible controls retained', () => {
  const more = html.indexOf('<details id="moreSettings"');
  const daily = html.indexOf('aria-label="日常陪伴"');
  const pair = html.indexOf('aria-label="贴贴"');
  assert.ok(daily >= 0 && pair > daily && more > pair);
  for (const id of ['mute','openAtLogin','show','hide']) assert.ok(html.indexOf('id="'+id+'"') < pair);
  assert.match(html, /id="openAtLogin"[^>]*checked/);
  for (const id of ['resetNest','hideWhenFullscreen','tonight','autoUpdate','checkUpdate','installUpdate']) {
    assert.ok(html.indexOf('id="'+id+'"') > more);
  }
  assert.match(html, /<details id="relayAdvanced" hidden>/);
  assert.match(html, /<details id="signalPanel">/);
  assert.match(html, /<details id="moreSettings" class="card">/);
  assert.match(html, /id="createInvite">生成并复制邀请/);
  assert.ok(html.indexOf('id="relayUrl"') > html.indexOf('id="networkAdvanced"'));
  assert.ok(html.indexOf('id="networkAdvanced"') > more);
  assert.ok(html.indexOf('id="licenseCode"') < more);
  assert.doesNotMatch(html.slice(pair, more), /中继服务地址|Worker 地址/);
});

test('create-and-copy is one action; a clipboard failure preserves invitation and fallback', async () => {
  const start = html.indexOf("  $('#createInvite').addEventListener");
  const end = html.indexOf("  $('#copyInvite').addEventListener", start);
  const inviteText = 'Aria贴贴配对\nhttps://test.workers.dev\n123456';
  for (const fail of [false, true]) {
    const nodes = {
      '#createInvite': { addEventListener(_, fn) { this.click = fn; } },
      '#inviteCopyStatus': {}, '#cuddleStatus': {}, '#relayUrl': { value: 'https://test.workers.dev' },
      '#inviteOut': {}, '#copyInvite': { disabled: false }, '#manualInvite': { open: false },
    };
    const copied = [];
    const state = {};
    vm.runInNewContext(html.slice(start,end), {
      $: selector => nodes[selector], state,
      render() {},
      window: { pet: { async createCuddleInvite() { return { inviteText, relay: {} }; },
        async copyText(value) { copied.push(value); if (fail) throw Error('clipboard busy'); } } },
    });
    await nodes['#createInvite'].click();
    assert.deepEqual(copied, [inviteText]);
    assert.equal(nodes['#inviteOut'].value, inviteText);
    assert.match(nodes['#inviteCopyStatus'].textContent, fail ? /邀请已生成，复制失败/ : /已完整复制/);
    assert.equal(nodes['#manualInvite'].open, fail);
  }
});

test('compact allowance never invents missing server balance and supports unlimited status',()=>{
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'../renderer/settings.html'),'utf8');
  const from=source.indexOf('    const fullyPaired ='), to=source.indexOf('    const u = state.update',from);
  const snippet=source.slice(from,to);
  const base={paired:true,pairState:'paired',status:'connected',trialUsed:2,trialLimit:10,trialRemaining:8,unlocked:false};
  function run(relay){
    const elements=new Map();
    require('node:vm').runInNewContext(snippet,{relay,invitePending:false,state:{syncCuddles:true},
      $:id=>{if(!elements.has(id))elements.set(id,{});return elements.get(id)}});
    return elements.get('#pairAllowance').textContent;
  }
  assert.match(run(base),/确认剩余次数/);
  assert.match(run({...base,entitlementKnown:true,status:'offline'}),/确认剩余次数/);
  assert.match(run({...base,entitlementKnown:true}),/还可贴贴 8 次/);
  assert.match(run({...base,entitlementKnown:true,unlocked:true,trialRemaining:null}),/永久解锁/);
  assert.match(run({...base,entitlementKnown:true,trialUsed:10,trialRemaining:0}),/已用完，请解锁/);
  assert.match(run({paired:false}),/配对后共享 10 次免费贴贴/);
});

test('only the pairing code is shown by default; the copied/hand-copy invitation stays intact',()=>{
  const from=html.indexOf('    const inviteText = inviteActive'), to=html.indexOf('    const expiryLabel',from);
  const snippet=html.slice(from,to);
  const invite='Aria贴贴配对\nhttps://test.workers.dev\n123456 789ABC DEFGHJ KMNPQR ST';
  for(const inviteActive of [true,false]){
    const nodes={'#inviteCodeOnly':{},'#inviteOut':{},'#inviteCopyStatus':{}};
    vm.runInNewContext(snippet,{relay:{inviteText:invite},inviteActive,$:id=>nodes[id]});
    assert.equal(nodes['#inviteCodeOnly'].textContent,inviteActive?'123456 789ABC DEFGHJ KMNPQR ST':'');
    assert.equal(nodes['#inviteOut'].value,inviteActive?invite:'');
  }
});

test('public free unlock code is visible before pairing and safely copied, never automatically redeemed',async()=>{
  const source=readFileSync(join(root,'cloudflare','worker.mjs'),'utf8');
  const code=source.match(/PUBLIC_UNLOCK_CODE = '([^']+)'/)[1];
  assert.ok(html.includes('id="freeCodeValue">'+code+'</code>'));
  const start=html.indexOf("  $('#copyFreeCode').addEventListener");
  const end=html.indexOf("  $('#redeemCode').addEventListener",start);
  for(const paired of [false,true]){
    const nodes={'#freeCodeValue':{textContent:code},'#copyFreeCode':{addEventListener(_,fn){this.click=fn}},
      '#freeCodeFeedback':{},'#relayAdvanced':{hidden:!paired,open:false},'#licenseCode':{value:''}};
    const copied=[];
    vm.runInNewContext(html.slice(start,end),{$:id=>nodes[id],window:{pet:{copyText:async(v)=>copied.push(v)}}});
    await nodes['#copyFreeCode'].click();
    assert.deepEqual(copied,[code]);
    assert.equal(nodes['#freeCodeFeedback'].textContent,'已复制');
    assert.equal(nodes['#relayAdvanced'].open,paired);
    assert.equal(nodes['#licenseCode'].value,paired?code:'');
  }
});
