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
  assert.match(html, /<details id="signalPanel">/);
  assert.match(html, /<details id="moreSettings" class="card">/);
  assert.match(html, /id="createInvite">生成并复制配对码/);
  assert.ok(html.indexOf('id="relayUrl"') > html.indexOf('id="networkAdvanced"'));
  assert.ok(html.indexOf('id="networkAdvanced"') > more);
  assert.ok(html.indexOf('id="licenseCode"') < more);
  for (const id of ['syncRow','testCuddle','signalPanel','pairManagement']) assert.ok(html.indexOf('id="'+id+'"') > more);
  assert.match(html, /id="chooseInvite"[^>]*>我要邀请<\/button>/);
  assert.match(html, /id="chooseJoin"[^>]*>接受邀请<\/button>/);
  assert.doesNotMatch(html.slice(pair, more), /中继服务地址|Worker 地址/);
});

test('one copy action creates an invite only if absent or expired, keeps valid copy intact, and supports clipboard failure', async () => {
  const start = html.indexOf("  $('#createInvite').addEventListener");
  const end = html.indexOf("  $('#joinInvite').addEventListener", start);
  const fresh = 'Aria贴贴配对\nhttps://test.workers.dev\n123456 789ABC DEFGHJ KMNPQR ST';
  const existing = 'Aria贴贴配对\nhttps://test.workers.dev\nAAAAAA BBBBBB CCCCCC DDDDDD EE';
  for (const [initial,expected,createCount,fail] of [
    [null,fresh,1,false],
    [{inviteText:existing,inviteExpiresAt:Date.now()+60_000,pairState:'pending'},existing,0,false],
    [{inviteText:existing,inviteExpiresAt:Date.now()-60_000,pairState:'pending'},fresh,1,false],
    [null,fresh,1,true],
  ]) {
    const nodes = {
      '#createInvite': { addEventListener(_, fn) { this.click = fn; } },
      '#cuddleStatus': {}, '#relayUrl': { value: 'https://test.workers.dev' },
      '#inviteOut': {focus(){this.focused=true;},select(){this.selected=true;}}, '#manualInvite': {hidden:true},
    };
    const copied = []; let created = 0;
    const state = {relay: initial};
    const ctx=vm.createContext({
      $: selector => nodes[selector], state,
      render() {},
      window: { pet: { async createCuddleInvite() { created++; return { inviteText:fresh, relay:{inviteText:fresh,pairState:'pending',inviteExpiresAt:Date.now()+60_000} }; },
        async copyText(value) { copied.push(value); if (fail) throw Error('clipboard busy'); } } },
    });
    vm.runInContext('let pairingBusy=false,pairingError="",inviteCopyOutcome=null;',ctx);
    ctx.render=()=>{const o=vm.runInContext('inviteCopyOutcome',ctx); nodes['#manualInvite'].hidden=o?.status!=='failed'; nodes['#inviteOut'].value=state.relay?.inviteText||'';};
    vm.runInContext(html.slice(start,end), ctx);
    await nodes['#createInvite'].click();
    assert.equal(created,createCount);
    assert.deepEqual(copied,[expected]);
    assert.equal(nodes['#inviteOut'].value,expected);
    assert.equal(vm.runInContext('inviteCopyOutcome.status',ctx),fail?'failed':'copied');
    assert.equal(nodes['#manualInvite'].hidden,!fail);
    if(fail) assert.equal(nodes['#inviteOut'].selected,true);
    assert.equal(vm.runInContext('pairingBusy',ctx),false);
  }
});
test('compact allowance never invents missing server balance and supports unlimited status',()=>{
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname,'../renderer/settings.html'),'utf8');
  const from=source.indexOf('    const quotaKnown ='), to=source.indexOf('    const u = state.update',from);
  const snippet=source.slice(from,to);
  const base={paired:true,pairState:'paired',status:'connected',trialUsed:2,trialLimit:10,trialRemaining:8,unlocked:false};
  function run(relay){
    const elements=new Map();
    require('node:vm').runInNewContext(snippet,{relay,fullyPaired:relay.paired,redeemBusy:false,state:{syncCuddles:true},
      $:id=>{if(!elements.has(id))elements.set(id,{});return elements.get(id)}});
    return elements.get('#pairAllowance').textContent;
  }
  assert.match(run(base),/剩余次数待联网确认/);
  assert.match(run({...base,entitlementKnown:true,status:'offline'}),/剩余次数待联网确认/);
  assert.match(run({...base,entitlementKnown:true}),/还可贴贴 8 次/);
  assert.match(run({...base,entitlementKnown:true,unlocked:true,trialRemaining:null}),/永久解锁/);
  assert.match(run({...base,entitlementKnown:true,trialUsed:10,trialRemaining:0}),/免费次数已用完/);
  assert.equal(run({paired:false}),'');
});

test('only reveal an active invitation on explicit request or clipboard failure',()=>{
  const from=html.indexOf('    const inviteText = inviteActive'), to=html.indexOf('    const expiryLabel',from);
  const snippet=html.slice(from,to);
  const invite='Aria贴贴配对\nhttps://test.workers.dev\n123456 789ABC DEFGHJ KMNPQR ST';
  for(const [inviteActive,outcome,expected] of [[true,null,true],[true,{text:invite,status:'copied'},true],
    [true,{text:invite,status:'view'},false],[true,{text:invite,status:'failed'},false],[true,{text:'old',status:'failed'},true],[false,{text:invite,status:'failed'},true]]){
    const nodes={'#inviteOut':{},'#manualInvite':{}};
    vm.runInNewContext(snippet,{relay:{inviteText:invite},inviteActive,invitePending:true,inviteCopyOutcome:outcome,$:id=>nodes[id]});
    assert.equal(nodes['#manualInvite'].hidden,expected);
    assert.equal(nodes['#inviteOut'].value,inviteActive?invite:'');
  }
});

test('unlink and cancel require confirmation, support return and preserve pairing on failure', async () => {
  const start = html.indexOf("  $('#unlinkCuddle').addEventListener");
  const end = html.indexOf('  async function redeemEnteredCode', start);
  assert.ok(html.indexOf('id="unlinkCuddle"') < html.indexOf('id="moreSettings"'));
  for (const pairState of ['pending','paired']) {
    const state = {relay:{paired:true,pairState}};
    const nodes = {};
    let calls = 0;
    const ctx = {
      state, pairingBusy:false, pairingError:'', unlinkMode:null, render(){},
      $:id=>nodes[id]??={focus(){},addEventListener(_,fn){this.click=fn;}},
      window:{pet:{async unlinkCuddle(){
        if (++calls === 1) throw Error('offline');
        return {paired:false,pairState:'unpaired'};
      }}},
    };
    vm.runInNewContext(html.slice(start,end),ctx);
    nodes['#unlinkCuddle'].click();
    nodes['#keepPair'].click();
    await nodes['#confirmUnlink'].click();
    assert.equal(calls,0);
    nodes['#unlinkCuddle'].click();
    await nodes['#confirmUnlink'].click();
    assert.equal(ctx.pairingError,'offline');
    assert.equal(state.relay.paired,true);
    nodes['#unlinkCuddle'].click();
    await nodes['#confirmUnlink'].click();
    assert.equal(state.relay.paired,false);
    assert.equal(ctx.pairOption,'invite');
    assert.equal(calls,2);
  }
});

test('trial redemption is manual only; never exposes, preloads, or copies the valid code',async()=>{
  const code='qa7code';
  const source=readFileSync(join(root,'cloudflare','worker.mjs'),'utf8');
  assert.doesNotMatch(source,/const PUBLIC_UNLOCK_CODE/);
  assert.match(source,/this.env.TRIAL_UNLOCK_CODE/);
  assert.ok(!html.includes(code),'Server trial code must never be embedded in the renderer');
  assert.doesNotMatch(html,/id="(?:freeCodeValue|copyFreeCode|useFreeCode)"/);
  const input=html.match(/<input id="licenseCode"[^>]+>/)[0];
  assert.doesNotMatch(input,/\bvalue=/);
  assert.match(input,/autocomplete="off"/);
  assert.equal((html.match(/id="licenseCode"/g)||[]).length,1);
  const start=html.indexOf('  async function redeemEnteredCode()');
  const end=html.indexOf('  // 托盘里的改动同步过来',start);
  for(const paired of [false,true]){
    const button=()=>({addEventListener(type,fn){this[type]=fn}});
    const entry={...button(),value:'',focus(){}};
    const nodes={'#redeemCode':button(),'#freeCodeFeedback':{},'#licenseCode':entry};
    const redeemed=[];
    const state={relay:{pairState:paired?'paired':'unpaired'}};
    vm.runInNewContext(html.slice(start,end),{$:id=>nodes[id],state,redeemBusy:false,render(){},
      window:{pet:{redeemCuddleCode:async(v)=>{redeemed.push(v);if(v!==code)throw Error('无效试用码');return {pairState:'paired',unlocked:true};}}}});
    await nodes['#redeemCode'].click();
    assert.deepEqual(redeemed,[]);
    assert.equal(nodes['#freeCodeFeedback'].textContent,'请输入试用码');
    entry.value='bad-code';
    await nodes['#redeemCode'].click();
    assert.deepEqual(redeemed,paired?['bad-code']:[]);
    assert.equal(entry.value,'bad-code');
    assert.match(nodes['#freeCodeFeedback'].textContent,paired?/无效/:/完成配对/);
    entry.value=' '+code+' ';
    await nodes['#redeemCode'].click();
    assert.equal(entry.value,paired?'':' '+code+' ');
    assert.deepEqual(redeemed,paired?['bad-code',code]:[]);
  }
});
