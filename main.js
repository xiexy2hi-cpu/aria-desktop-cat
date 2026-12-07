const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage, Notification } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { autoUpdater } = require('electron-updater');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let win = null;
let tray = null;
let quitting = false;
let interactiveNow = false;

const settings = {
  scale: 1,
  mute: false,
  tonightAwake: false,
  openAtLogin: false,
  autoUpdate: true,
};

const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    Object.assign(settings, JSON.parse(fs.readFileSync(settingsPath(), 'utf8')));
  } catch {
    /* 首次运行 */
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2));
  } catch {
    /* ignore */
  }
}

// 开机自启：写 HKCU\...\Run。开发模式（electron.exe .）不注册，避免把调试入口写进系统
function applyLoginItem(on) {
  if (!app.isPackaged) {
    console.log('[login-item] 开发模式，跳过注册（打包后生效）');
    return;
  }
  try {
    app.setLoginItemSettings({
      openAtLogin: !!on,
      path: process.execPath,
      args: [],
    });
  } catch (err) {
    console.error('[login-item] 设置失败', err);
  }
}

function loginItemEnabled() {
  if (!app.isPackaged) return settings.openAtLogin;
  try {
    return app.getLoginItemSettings().openAtLogin;
  } catch {
    return settings.openAtLogin;
  }
}

// ---------- 自动更新 ----------
// 发布源在 package.json 的 build.publish（GitHub Releases）。
// 状态机：idle → checking → (available → downloading → ready) | latest | error
const update = {
  status: app.isPackaged ? 'idle' : 'dev',
  version: null,
  percent: 0,
  error: null,
};

function setUpdateState(patch) {
  Object.assign(update, patch);
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('cmd', { cmd: 'update-state', value: { ...update } });
  }
}

function notifyUpdateReady(version) {
  if (!Notification.isSupported()) return;
  try {
    const n = new Notification({
      title: 'Aria 有新版本',
      body: `v${version} 已下载完成，点此重启生效；也可以在设置里稍后安装。`,
      silent: true,
    });
    n.on('click', () => installUpdate());
    n.show();
  } catch {
    /* 通知失败不影响主流程 */
  }
}

function checkForUpdates(manual = false) {
  if (!app.isPackaged) {
    setUpdateState({ status: 'dev', error: null });
    return Promise.resolve();
  }
  if (update.status === 'downloading' || update.status === 'available') {
    return Promise.resolve(); // 已在下载，不重复触发
  }
  setUpdateState({ status: 'checking', error: null });
  return autoUpdater.checkForUpdates().catch((err) => {
    setUpdateState({
      status: 'error',
      error: String((err && err.message) || err || '未知错误'),
    });
    if (manual) console.log('[update] 检查失败:', update.error);
  });
}

function installUpdate() {
  if (update.status !== 'ready') return false;
  // 第二个参数 true = 静默安装；第一个 true = 安装后自动重启
  autoUpdater.quitAndInstall(true, true);
  return true;
}

function setupUpdater() {
  if (!app.isPackaged) {
    console.log('[update] 开发模式，跳过自动更新');
    return;
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true; // 用户没点重启，下次正常退出时装
  autoUpdater.logger = null;

  // 本地/自建源调试用：ARIA_UPDATE_URL=http://127.0.0.1:8000
  if (process.env.ARIA_UPDATE_URL) {
    autoUpdater.setFeedURL({ provider: 'generic', url: process.env.ARIA_UPDATE_URL });
    console.log('[update] 使用覆盖源', process.env.ARIA_UPDATE_URL);
  }

  autoUpdater.on('checking-for-update', () => setUpdateState({ status: 'checking', error: null }));
  autoUpdater.on('update-available', (info) => {
    setUpdateState({ status: 'available', version: info.version });
    console.log('[update] 发现新版本', info.version);
    if (tray) buildTray();
  });
  autoUpdater.on('update-not-available', () => setUpdateState({ status: 'latest', percent: 0 }));
  autoUpdater.on('download-progress', (p) => {
    setUpdateState({ status: 'downloading', percent: Math.round(p.percent || 0) });
  });
  autoUpdater.on('update-downloaded', (info) => {
    setUpdateState({ status: 'ready', version: info.version, percent: 100 });
    console.log('[update] 下载完成', info.version, info.downloadedFile || '');
    if (tray) buildTray();
    notifyUpdateReady(info.version);
  });
  autoUpdater.on('error', (err) => {
    setUpdateState({ status: 'error', error: String((err && err.message) || err) });
    console.error('[update] 错误:', update.error);
  });

  // 启动 15 秒后查一次（避开启动高峰），之后每 4 小时
  const kick = () => {
    if (settings.autoUpdate) checkForUpdates(false);
  };
  setTimeout(kick, 15000);
  setInterval(kick, 4 * 60 * 60 * 1000);
}

function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();

  win = new BrowserWindow({
    x: workArea.x,
    y: workArea.y,
    width: workArea.width,
    height: workArea.height,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    type: 'toolbar',
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      webSecurity: false, // 允许把本地 PNG 上传到 WebGL（file:// 下 canvas 会被视为跨域）
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.once('ready-to-show', () => {
    win.showInactive();
  });
  global.__win = win; // 诊断用：Node inspector 里可读窗口状态

  win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`);
  });
  win.webContents.on('did-fail-load', (_e, code, desc) => {
    console.error('[did-fail-load]', code, desc);
  });

  win.on('closed', () => {
    win = null;
  });

  // F12 打开调试
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') {
      win.webContents.openDevTools({ mode: 'detach' });
      event.preventDefault();
    }
  });
}

function send(cmd, value) {
  if (win && !win.isDestroyed()) win.webContents.send('cmd', { cmd, value });
}

function toggleVisible() {
  if (!win) return;
  if (win.isVisible()) win.hide();
  else win.showInactive();
}

function buildTray() {
  if (tray) {
    tray.destroy();
    tray = null;
  }
  const iconPath = path.join(__dirname, 'assets', 'icon.png');
  let icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) icon = nativeImage.createEmpty();

  tray = new Tray(icon);
  tray.setToolTip('Aria小猫咪');

  const menu = Menu.buildFromTemplate([
    { label: '显示 / 隐藏', click: toggleVisible },
    { type: 'separator' },
    { label: '演一次 · 扑蝶', click: () => send('pounce') },
    { label: '喂饭', click: () => send('feed') },
    { label: '让它睡一会儿', click: () => send('sleep') },
    { label: '摸摸它', click: () => send('pet') },
    { type: 'separator' },
    {
      label: '大小',
      submenu: [
        { label: '小', type: 'radio', checked: settings.scale === 0.8, click: () => setScale(0.8) },
        { label: '中', type: 'radio', checked: settings.scale === 1, click: () => setScale(1) },
        { label: '大', type: 'radio', checked: settings.scale === 1.25, click: () => setScale(1.25) },
      ],
    },
    {
      label: '静音',
      type: 'checkbox',
      checked: settings.mute,
      click: (item) => {
        settings.mute = item.checked;
        saveSettings();
        send('mute', settings.mute);
      },
    },
    {
      label: '开机自动启动',
      type: 'checkbox',
      checked: settings.openAtLogin,
      click: (item) => {
        settings.openAtLogin = item.checked;
        saveSettings();
        applyLoginItem(settings.openAtLogin);
      },
    },
    {
      label: '今晚熬夜一次（23:00 不静默）',
      type: 'checkbox',
      checked: settings.tonightAwake,
      click: (item) => {
        settings.tonightAwake = item.checked;
        saveSettings();
        send('tonight', settings.tonightAwake);
      },
    },
    { type: 'separator' },
    ...(update.status === 'ready'
      ? [{ label: `重启以更新到 v${update.version}`, click: () => installUpdate() }]
      : []),
    { label: '检查更新', click: () => checkForUpdates(true) },
    { label: '设置…', click: () => openSettings() },
    { type: 'separator' },
    {
      label: '退出',
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
  tray.on('click', toggleVisible);
  tray.on('double-click', toggleVisible);
}

function setScale(v) {
  settings.scale = v;
  saveSettings();
  send('scale', v);
  if (tray) buildTray();
}

// ---------- 设置窗口 ----------
let settingsWin = null;

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }

  settingsWin = new BrowserWindow({
    width: 440,
    height: 760,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: 'Aria小猫咪 · 设置',
    backgroundColor: '#151922',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  settingsWin.setMenu(null);
  settingsWin.loadFile(path.join(__dirname, 'renderer', 'settings.html'));
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.on('closed', () => {
    settingsWin = null;
  });
}

ipcMain.on('interactive', (_e, on) => {
  if (!win || win.isDestroyed()) return;
  const next = !!on;
  if (next === interactiveNow) return;
  interactiveNow = next;
  console.log(`[hover] interactive=${next}`);
  if (next) {
    win.setIgnoreMouseEvents(false);
  } else {
    win.setIgnoreMouseEvents(true, { forward: true });
  }
});

ipcMain.on('opacity', (_e, v) => {
  if (!win || win.isDestroyed()) return;
  win.setOpacity(Math.max(0.2, Math.min(1, Number(v) || 1)));
});

ipcMain.handle('get-settings', () => ({
  ...settings,
  packaged: app.isPackaged,
  version: app.getVersion(),
  update: { ...update },
}));

// 设置窗口 → 主进程：统一入口，改动立即生效并回写
ipcMain.handle('set-setting', (_e, key, value) => {
  switch (key) {
    case 'scale':
      setScale(Number(value) || 1);
      break;
    case 'mute':
      settings.mute = !!value;
      saveSettings();
      send('mute', settings.mute);
      break;
    case 'tonightAwake':
      settings.tonightAwake = !!value;
      saveSettings();
      send('tonight', settings.tonightAwake);
      break;
    case 'openAtLogin':
      settings.openAtLogin = !!value;
      saveSettings();
      applyLoginItem(settings.openAtLogin);
      if (tray) buildTray();
      break;
    case 'autoUpdate':
      settings.autoUpdate = !!value;
      saveSettings();
      if (settings.autoUpdate) checkForUpdates(true);
      break;
    case 'checkUpdate':
      checkForUpdates(true);
      break;
    case 'installUpdate':
      installUpdate();
      break;
    case 'visible':
      if (win && !win.isDestroyed()) {
        if (value) win.showInactive();
        else win.hide();
      }
      break;
    default:
      break;
  }

  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('cmd', { cmd: 'settings', value: { ...settings } });
  }
  return {
    ...settings,
    packaged: app.isPackaged,
    version: app.getVersion(),
    loginItemActive: loginItemEnabled(),
    update: { ...update },
  };
});

ipcMain.on('quit', () => {
  quitting = true;
  app.quit();
});

app.on('second-instance', () => {
  if (win) {
    win.showInactive();
  }
});

app.whenReady().then(() => {
  loadSettings();
  createWindow();
  buildTray();
  applyLoginItem(settings.openAtLogin);

  // 屏幕分辨率 / 任务栏变化时重新铺满工作区
  const relayout = () => {
    if (!win || win.isDestroyed()) return;
    const { workArea } = screen.getPrimaryDisplay();
    win.setBounds(workArea);
  };
  screen.on('display-metrics-changed', relayout);
  screen.on('display-added', relayout);
  screen.on('display-removed', relayout);

  setupUpdater();

  // 开发调试：直接弹出设置窗口
  if (process.env.ARIA_DEBUG_SETTINGS) {
    setTimeout(() => openSettings(), 1200);
  }
});

app.on('before-quit', () => {
  quitting = true;
});

app.on('window-all-closed', () => {
  app.quit();
});
