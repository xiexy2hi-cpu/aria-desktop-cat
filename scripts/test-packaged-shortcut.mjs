import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

// Installed production package on a throwaway profile; no live pairing or
// updater access. Pass the actual installed Aria.exe, not electron.exe.
assert.equal(process.platform, 'win32');
const exe = resolve(process.argv[2] || 'dist/win-unpacked/Aria.exe');
const basePort = Number(process.argv[3] || 9261);
assert.ok(Number.isInteger(basePort) && basePort >= 1024 && basePort < 65535);
const dir = mkdtempSync(join(tmpdir(), 'AriaShortcutQA-'));
const launchEnv = {...process.env};
delete launchEnv.ARIA_DEBUG_SETTINGS;
const trial = profile => ['--aria-pair-test', '--user-data-dir=' + profile];
const children = new Set();
const report = [];
function launch(profile, flags = [], port = null) {
  const args = [...trial(profile), ...flags,
    ...(port ? ['--remote-debugging-address=127.0.0.1','--remote-debugging-port=' + port] : [])];
  const child = spawn(exe, args, {cwd:dirname(exe), env:launchEnv, stdio:'ignore'});
  const exited = new Promise((resolve,reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({code, signal}));
  });
  children.add(child);
  exited.then(() => children.delete(child), () => children.delete(child));
  child.exited = exited;
  return child;
}
async function until(fn, label, ms = 25000) {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try { const result = await fn(); if (result) return result; }
    catch(e) { last = e; }
    await wait(100);
  }
  throw Error(label + (last ? ': ' + last.message : ''));
}
const pages = async port => (await (await fetch('http://127.0.0.1:'+port+'/json')).json()).filter(p=>p.type==='page');
const petPage = async port => (await pages(port)).find(p=>p.url.endsWith('/renderer/index.html'));
const settingsPage = async port => (await pages(port)).find(p=>p.url.endsWith('/renderer/settings.html'));
async function inspect(page, expression) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  try {
    return await new Promise((resolve,reject)=>{
      const timer = setTimeout(()=>reject(Error('CDP evaluation timed out')), 5000);
      function finish(fn, value) { clearTimeout(timer); fn(value); }
      ws.addEventListener('error',()=>finish(reject,Error('CDP websocket failed')), {once:true});
      ws.addEventListener('open',()=>ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression,returnByValue:true}})), {once:true});
      ws.addEventListener('message', e=>{
        const r=JSON.parse(e.data);
        if(r.id!==1)return;
        if(r.error||r.result.exceptionDetails)finish(reject,Error(JSON.stringify(r.error||r.result.exceptionDetails)));
        else finish(resolve,r.result.result.value);
      });
    });
  } finally { ws.close(); }
}
async function waitSettings(port) {
  return await until(async()=>{
    const target = await settingsPage(port);
    if (!target) return false;
    const s=await inspect(target, "typeof state !== 'undefined' && ({version:state.version,isolatedTrial:state.isolatedTrial,loginItemActive:state.loginItemActive,openAtLogin:state.openAtLogin,visible:document.visibilityState==='visible'})");
    if (!s.version || !s.visible) return false;
    assert.equal(s.isolatedTrial, true, 'Shortcut left isolated mode');
    assert.equal(s.loginItemActive, false, 'Trial registered real login startup');
    assert.equal(s.openAtLogin, true, 'Fresh profile default startup choice changed');
    return target;
  },'Visible Settings window did not appear');
}
function registryAria() {
  try {
    return execFileSync('reg.exe',['query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'],{encoding:'utf8',stdio:['ignore','pipe','ignore']})
      .split(/\r?\n/).filter(s=>/aria|desktop.cat/i.test(s)).map(s=>s.trim()).sort();
  } catch (e) {
    if (e.status===1) return [];
    throw e;
  }
}
function shortcut(profile) {
  const file = join(dir,'Aria QA.lnk');
  // Invoke a real desktop-style Windows link, using exactly the RC7 trial
  // shortcut arguments. PowerShell uses ShellExecute for the .lnk target.
  const env = {...launchEnv, ARIA_QA_LINK:file, ARIA_QA_EXE:exe,
    ARIA_QA_ARGS:'--aria-pair-test --aria-open-settings --user-data-dir="' + profile + '"'};
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',[
    '$sh=New-Object -ComObject WScript.Shell;',
    '$link=$sh.CreateShortcut($env:ARIA_QA_LINK);',
    '$link.TargetPath=$env:ARIA_QA_EXE;',
    '$link.WorkingDirectory=Split-Path $env:ARIA_QA_EXE;',
    '$link.Arguments=$env:ARIA_QA_ARGS;',
    '$link.Save(); Start-Process -FilePath $env:ARIA_QA_LINK',
  ].join(' ')],{env,stdio:'pipe',timeout:15000});
}
async function exitSoon(child) {
  const r = await Promise.race([child.exited, wait(15000).then(()=>null)]);
  assert.ok(r, 'Second process did not surrender the existing single-instance lock');
  assert.equal(r.code,0);
}
async function stop(child) {
  if (child.exitCode === null && child.signalCode === null) {
    try { execFileSync('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{stdio:'ignore'}); }
    catch(e) { if(child.exitCode === null && child.signalCode === null)throw e; }
    await child.exited;
  }
}

const registryBefore = registryAria();
try {
  const profile = join(dir,'silent profile');
  const primary = launch(profile,['--aria-background','--aria-open-settings'],basePort);
  const pet = await until(()=>petPage(basePort),'Silent launch pet not found');
  await until(()=>inspect(pet,'Boolean(window.__pet?.cat?.ready)'),'Silent launch pet did not initialize');
  await wait(800);
  assert.equal(await settingsPage(basePort),undefined,'Automatic startup displayed Settings');
  await exitSoon(launch(profile,['--updated','--aria-open-settings']));
  await wait(800);
  assert.equal(await settingsPage(basePort),undefined,'Silent update relaunch displayed Settings');
  shortcut(profile);
  const settings = await waitSettings(basePort);
  assert.equal((await petPage(basePort)).id,pet.id,'Shortcut replaced the running pet');
  await exitSoon(launch(profile,['--aria-open-settings']));
  assert.equal((await waitSettings(basePort)).id,settings.id,'Repeated launch created a new Settings window');
  const openPages = await pages(basePort);
  assert.equal(openPages.filter(p=>p.url.endsWith('/renderer/index.html')).length,1);
  assert.equal(openPages.filter(p=>p.url.endsWith('/renderer/settings.html')).length,1);
  report.push('silent login and update; actual .lnk opens existing pet Settings; repeat exits and retains same pet and Settings targets');
  await stop(primary);

  const cold = launch(join(dir,'cold profile'),['--aria-open-settings'],basePort+1);
  await until(()=>petPage(basePort+1),'Cold shortcut pet not found');
  await waitSettings(basePort+1);
  await stop(cold);
  assert.deepEqual(registryAria(),registryBefore,'Isolated trial modified Aria Windows login registration');
  report.push('cold explicit shortcut opens Settings; Windows startup registry unchanged');
  console.log('Packaged shortcut verified:',JSON.stringify(report));
} finally {
  for (const child of [...children]) await stop(child).catch(e=>console.warn('Cleanup:',e.message));
  try { rmSync(dir,{recursive:true,force:true,maxRetries:3,retryDelay:250}); } catch {}
}
