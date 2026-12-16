'use strict';
const assert = require('node:assert/strict');
const { app, BrowserWindow, screen } = require('electron');
const { setTimeout: wait } = require('node:timers/promises');
const { makeForegroundFullscreenProbe } = require('../desktop-nest.cjs');

async function until(check, what, ms=6500) {
  for (const end=Date.now()+ms;Date.now()<end;) {
    if(check()) return;
    await wait(80);
  }
  throw Error(what);
}

app.whenReady().then(async () => {
  assert.equal(process.platform,'win32');
  const {workArea}=screen.getPrimaryDisplay();
  const win=new BrowserWindow({
    x:workArea.x+35,y:workArea.y+35,
    width:Math.min(680,workArea.width-70),height:Math.min(420,workArea.height-70),
    show:false,autoHideMenuBar:true,title:'Aria foreground geometry QA',
  });
  try {
    await win.loadURL('data:text/html,<title>Aria fullscreen QA</title>');
    win.show();win.focus();
    // Include our own test window. Production excludes Aria itself.
    const probe=makeForegroundFullscreenProbe({pid:-1});
    const bytes=win.getNativeWindowHandle();
    const handle=bytes.length>=8?bytes.readBigUInt64LE(0):BigInt(bytes.readUInt32LE(0));
    assert.equal(probe.checkHandle(handle),false,'ordinary window must not count as fullscreen');
    win.maximize();
    await until(()=>win.isMaximized(),'test window failed to maximize');
    assert.equal(probe.checkHandle(handle),false,'ordinary maximized window must not count as fullscreen');
    win.setFullScreen(true);
    await until(()=>win.isFullScreen()&&probe.checkHandle(handle),'native detector did not see real fullscreen window');
    // Some hosted Windows runners have a noninteractive foreground session.
    // Native window geometry is still verified there without pretending focus worked.
    let foreground = 'not focusable on runner';
    if (win.isFocused()) {
      await until(()=>probe(),'focused fullscreen window not detected via foreground API');
      foreground='verified';
    }
    win.setFullScreen(false);
    await until(()=>!win.isFullScreen()&&!probe.checkHandle(handle),'fullscreen detector did not clear after exit');
    console.log(JSON.stringify({nativeWindowsBounds:true,maximizedExcluded:true,fullscreenEnteredAndExited:true,foreground}));
  } finally { win.destroy(); }
}).then(()=>app.exit(0),err=>{console.error(err);app.exit(1)});
