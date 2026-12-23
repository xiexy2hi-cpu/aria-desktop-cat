const { app, BrowserWindow, Tray, Menu, ipcMain, screen, nativeImage, Notification, safeStorage, clipboard } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID, randomBytes } = require('node:crypto');
const { autoUpdater } = require('electron-updater');
const { normalizeNest, shouldShowPet, makeForegroundFullscreenProbe } = require(path.join(__dirname, 'desktop-nest.cjs'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

let win = null;
let tray = null;
let quitting = false;
let interactiveNow = false;
let manualPetVisible = true;
let petWindowReady = false;
let foregroundFullscreen = false;
let fullscreenProbe = null;
let fullscreenTimer = null;

const ARIA_ICON = path.join(__dirname, 'assets', 'aria-avatar.png');
const LOGIN_LAUNCH_ARGS = ['--aria-background'];
const ISOLATED_TEST_FLAG = '--aria-pair-test';
const OPEN_SETTINGS_FLAG = '--aria-open-settings';
function isBackgroundLaunch(args) {
  // Automatic startup and updater relaunch are always silent. Isolated QA
  // remains silent unless the user deliberately opens its desktop shortcut.
  return args.includes(LOGIN_LAUNCH_ARGS[0]) || args.includes('--updated') ||
    (args.includes(ISOLATED_TEST_FLAG) && !args.includes(OPEN_SETTINGS_FLAG));
}

const DEFAULT_CUDDLE_RELAY_URL = 'https://aria-cuddle-relay.xiexy2hi.workers.dev';
const FEEDBACK_URL = 'https://aria-feedback.xiexy2hi.workers.dev/v1/feedback';
const FEEDBACK_MAX_LENGTH = 500;
let pendingFeedback = null;
let feedbackInFlight = false;
let feedbackLastSent = 0;
const CUDDLE_SIGNALS = new Map([['miss-you', '贴贴'], ['cheer', '加油'], ['goodnight', '晚安']]);

const settings = {
  scale: 1,
  nest: null,
  nestOccupied: true,
  hideWhenFullscreen: true,
  mute: false,
  tonightAwake: false,
  openAtLogin: true,
  autoUpdate: true,
  syncCuddles: true,
  cuddleRelayUrl: DEFAULT_CUDDLE_RELAY_URL,
};

let cuddleCredential = null;
let cuddleStatus = 'unpaired';
let cuddlePeerOnline = false;
let cuddleError = '';
let cuddleRelayDisplayReceipts = false;
let cuddleEntitlement = { used: 0, limit: 10, unlocked: false, remaining: 10 };
let cuddleEntitlementKnown = false;
let localInstallationId = null;

const settingsPath = () => path.join(app.getPath('userData'), 'settings.json');

function loadSettings() {
  try {
    Object.assign(settings, JSON.parse(fs.readFileSync(settingsPath(), 'utf8')));
  } catch {
    /* 首次运行 */
  }
  settings.nest = normalizeNest(settings.nest);
  settings.nestOccupied = settings.nestOccupied !== false;
  settings.hideWhenFullscreen = settings.hideWhenFullscreen !== false;
  // Default on for profiles with no saved choice; keep explicit opt-outs.
  settings.openAtLogin = settings.openAtLogin !== false;
  if (!settings.cuddleRelayUrl) settings.cuddleRelayUrl = DEFAULT_CUDDLE_RELAY_URL;
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2));
  } catch {
    /* ignore */
  }
}

const cuddleCredentialPath = () => path.join(app.getPath('userData'), 'cuddle-credential.bin');
const installationIdPath = () => path.join(app.getPath('userData'), 'installation-id');

function getInstallationId() {
  if (localInstallationId) return localInstallationId;
  try {
    const value = fs.readFileSync(installationIdPath(), 'utf8').trim();
    if (/^[a-f0-9]{32}$/.test(value)) {
      localInstallationId = value;
      return value;
    }
  } catch {}
  localInstallationId = randomBytes(16).toString('hex');
  fs.mkdirSync(path.dirname(installationIdPath()), { recursive: true });
  fs.writeFileSync(installationIdPath(), localInstallationId, { encoding: 'utf8', mode: 0o600 });
  return localInstallationId;
}

function formatInviteCode(code) {
  return String(code).match(/.{1,6}/g)?.join(' ') || String(code);
}

function parseCuddleInvite(rawInvite, defaultUrl) {
  const text = String(rawInvite || '').normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '');
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const rawUrl = lines.find((line) => /^https:\/\//i.test(line)) || defaultUrl;
  const codeLine = lines.find((line) => {
    const compact = line.replace(/\s+/g, '');
    return /^[A-Za-z0-9_-]{20,40}$/.test(compact);
  });
  if (!codeLine) throw new Error('没找到配对码。请粘贴完整邀请，或只粘贴 20–40 位配对码');
  const hasGroups = /\s/.test(codeLine);
  const inviteCode = codeLine.replace(/\s+/g, '');
  if (hasGroups && /^[0-9A-HJKMNP-TV-Z\s]+$/i.test(codeLine)) {
    return { rawUrl, inviteCode: inviteCode.toUpperCase() };
  }
  return { rawUrl, inviteCode };
}

function loadCuddleCredential() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return;
    const encoded = fs.readFileSync(cuddleCredentialPath(), 'utf8');
    cuddleCredential = JSON.parse(safeStorage.decryptString(Buffer.from(encoded, 'base64')));
    settings.cuddleRelayUrl = cuddleCredential.relayUrl;
    cuddleStatus = 'offline';
  } catch {
    cuddleCredential = null;
  }
}

function persistCuddleCredential(value) {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Windows 安全存储不可用，无法安全保存贴贴配对凭据');
  }
  const encrypted = safeStorage.encryptString(JSON.stringify(value)).toString('base64');
  fs.mkdirSync(path.dirname(cuddleCredentialPath()), { recursive: true });
  fs.writeFileSync(cuddleCredentialPath(), encrypted, 'utf8');
  cuddleCredential = value;
}

function saveCuddleCredential(value) {
  persistCuddleCredential(value);
  settings.cuddleRelayUrl = value.relayUrl;
  settings.syncCuddles = true;
  saveSettings();
}

function clearCuddleCredential() {
  finishCuddle('unconfirmed');
  try { fs.unlinkSync(cuddleCredentialPath()); } catch {}
  cuddleCredential = null;
  cuddlePeerOnline = false;
  cuddleError = '';
  cuddleStatus = 'unpaired';
  cuddleEntitlement = { used: 0, limit: 10, unlocked: false, remaining: 10 };
  cuddleEntitlementKnown = false;
  if (win && !win.isDestroyed()) win.webContents.send('cuddle-relay-disconnect');
  publishCuddleState();
}

function cuddleSnapshot() {
  const inviteExpiresAt = Number(cuddleCredential?.inviteExpiresAt) || null;
  const inviteText = cuddleCredential?.pairComplete !== true
    && cuddleCredential?.inviteCode
    && inviteExpiresAt > Date.now()
    ? `Aria贴贴配对\n${cuddleCredential.relayUrl}\n${formatInviteCode(cuddleCredential.inviteCode)}`
    : '';
  return {
    paired: !!cuddleCredential,
    pairState: !cuddleCredential ? 'unpaired' : cuddleCredential.pairComplete === true ? 'paired' : 'pending',
    status: cuddleStatus,
    peerOnline: cuddlePeerOnline,
    error: cuddleError,
    entitlementKnown: cuddleEntitlementKnown,
    trialUsed: cuddleEntitlement.used,
    trialLimit: cuddleEntitlement.limit,
    trialRemaining: cuddleEntitlement.remaining,
    unlocked: cuddleEntitlement.unlocked,
    relayUrl: cuddleCredential?.relayUrl || settings.cuddleRelayUrl || '',
    inviteText,
    inviteExpiresAt,
  };
}

function publishCuddleState() {
  const value = cuddleSnapshot();
  send('desktop-invite-state', { paired: value.pairState === 'paired' });
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.webContents.send('cmd', { cmd: 'cuddle-state', value });
  }
}

function setCuddleStatus(status, { peerOnline = cuddlePeerOnline, error = '' } = {}) {
  cuddleStatus = status;
  if (status !== 'connected') cuddleEntitlementKnown = false;
  cuddlePeerOnline = !!peerOnline;
  cuddleError = String(error || '');
  publishCuddleState();
}

function updateCuddleEntitlement(value = {}) {
  const used = Number(value.used);
  const limit = Number(value.limit);
  if (!Number.isSafeInteger(used) || used < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return;
  if (!Number.isSafeInteger(value.used) || !Number.isSafeInteger(value.limit)) return;
  const unlocked = value.unlocked === true;
  const remaining = unlocked ? null : Number(value.remaining);
  cuddleEntitlementKnown = true;
  cuddleEntitlement = {
    used: Math.min(used, limit),
    limit,
    unlocked,
    remaining: unlocked ? null : (Number.isSafeInteger(remaining) ? Math.max(0, remaining) : Math.max(0, limit - used)),
  };
  publishCuddleState();
}

function updateCuddlePairState(pairComplete, inviteExpiresAt) {
  if (!cuddleCredential || typeof pairComplete !== 'boolean') return;
  const next = { ...cuddleCredential, pairComplete };
  if (pairComplete) {
    delete next.inviteCode;
    next.inviteExpiresAt = null;
  } else if (Number.isSafeInteger(inviteExpiresAt) && inviteExpiresAt > 0) {
    next.inviteExpiresAt = inviteExpiresAt;
    if (inviteExpiresAt <= Date.now()) delete next.inviteCode;
  }
  if (next.pairComplete === cuddleCredential.pairComplete
    && next.inviteExpiresAt === cuddleCredential.inviteExpiresAt
    && next.inviteCode === cuddleCredential.inviteCode) return;
  try {
    persistCuddleCredential(next);
    publishCuddleState();
  } catch (error) {
    console.error('[cuddle] 配对状态保存失败', error);
  }
}

function relayUrl(value) {
  let url;
  try { url = new URL(String(value || '').trim()); } catch { throw new Error('请输入有效的 Cloudflare Worker 地址'); }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('中继地址必须是 HTTPS 地址');
  }
  if (!url.hostname.endsWith('.workers.dev')) {
    throw new Error('当前版本请使用 Cloudflare 提供的 workers.dev 地址');
  }
  return url.origin;
}

function validatePairCredentials(result, includeInvite = false) {
  if (!result || !/^[a-f0-9]{32}$/.test(result.pairId || '') || !/^[A-Za-z0-9_-]{40,50}$/.test(result.deviceToken || '')) {
    throw new Error('中继服务返回的配对凭据无效');
  }
  if (includeInvite && !/^[A-Za-z0-9_-]{20,40}$/.test(result.inviteCode || '')) {
    throw new Error('中继服务返回的邀请码无效');
  }
  if (includeInvite && (!Number.isSafeInteger(Number(result.inviteExpiresAt)) || Number(result.inviteExpiresAt) <= Date.now())) {
    throw new Error('中继服务返回的邀请码有效期无效');
  }
  return result;
}

async function relayPost(baseUrl, endpoint, body) {
  const response = await fetch(`${baseUrl}${endpoint}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `中继服务返回 HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return data;
}

function sendCuddleRelayConfig() {
  if (!win || win.isDestroyed()) return;
  if (!settings.syncCuddles || !cuddleCredential) {
    win.webContents.send('cuddle-relay-disconnect');
    return;
  }
  win.webContents.send('cuddle-relay-config', {
    relayUrl: cuddleCredential.relayUrl,
    pairId: cuddleCredential.pairId,
    deviceToken: cuddleCredential.deviceToken,
  });
}

function isSettingsSender(event) {
  return !!settingsWin && !settingsWin.isDestroyed() && event.sender === settingsWin.webContents;
}

// 开机自启：写 HKCU\...\Run。开发模式（electron.exe .）不注册，避免把调试入口写进系统
function applyLoginItem(on) {
  if (process.argv.includes(ISOLATED_TEST_FLAG)) return;
  if (!app.isPackaged) {
    console.log('[login-item] 开发模式，跳过注册（打包后生效）');
    return;
  }
  try {
    app.setLoginItemSettings({
      openAtLogin: !!on,
      path: process.execPath,
      args: LOGIN_LAUNCH_ARGS,
    });
  } catch (err) {
    console.error('[login-item] 设置失败', err);
  }
}

function loginItemEnabled() {
  if (!app.isPackaged) return settings.openAtLogin;
  if (process.argv.includes(ISOLATED_TEST_FLAG)) return false;
  try {
    return app.getLoginItemSettings({ path: process.execPath, args: LOGIN_LAUNCH_ARGS }).openAtLogin;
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
  if (process.argv.includes(ISOLATED_TEST_FLAG)) return Promise.resolve();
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
  if (process.argv.includes(ISOLATED_TEST_FLAG)) return;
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
  interactiveNow = false;
  win.setIgnoreMouseEvents(true, { forward: true });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.once('ready-to-show', () => {
    petWindowReady = true;
    updateFullscreen();
  });
  global.__win = win; // 诊断用：Node inspector 里可读窗口状态

  win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`);
  });
  win.webContents.on('did-fail-load', (_e, code, desc) => {
    console.error('[did-fail-load]', code, desc);
  });

  win.on('closed', () => {
    petWindowReady = false;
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

const displayReceipts = new Map();
const RECEIPT_TTL_MS = 7500;

function canDisplayCuddle() {
  if (!petWindowReady || !win || win.isDestroyed() || !win.isVisible()) return false;
  // Recheck foreground state across the 350ms polling gap. Do not show/raise the pet to deliver.
  try {
    if (settings.hideWhenFullscreen && fullscreenProbe && fullscreenProbe()) return false;
  } catch {
    // A probe failure is not proof the pet is on screen.
    return false;
  }
  return shouldShowPet(manualPetVisible, settings.hideWhenFullscreen, foregroundFullscreen);
}

function completeDisplayReceipt(id, rendered) {
  const pending = displayReceipts.get(id);
  if (!pending) return;
  displayReceipts.delete(id);
  clearTimeout(pending.timer);
  if (!win || win.isDestroyed()) return;
  win.webContents.send('cuddle-relay-send', {
    type: rendered && canDisplayCuddle() ? 'cuddle-rendered' : 'cuddle-not-rendered',
    id,
  });
}

function reconcilePetVisibility() {
  if (!petWindowReady || !win || win.isDestroyed()) return;
  const shouldShow = shouldShowPet(manualPetVisible, settings.hideWhenFullscreen, foregroundFullscreen);
  if (shouldShow && !win.isVisible()) win.showInactive();
  else if (!shouldShow && win.isVisible()) {
    win.hide();
    for (const id of displayReceipts.keys()) completeDisplayReceipt(id, false);
  }
}

function updateFullscreen() {
  let next = false;
  if (settings.hideWhenFullscreen && fullscreenProbe) {
    try { next = fullscreenProbe(); } catch (error) {
      console.warn('[desktop-nest] 无法读取前台窗口，保留桌宠可见状态', error.message);
      fullscreenProbe = null;
    }
  }
  foregroundFullscreen = next;
  reconcilePetVisibility();
}

function startFullscreenWatch() {
  if (process.platform !== 'win32' || process.argv.includes(ISOLATED_TEST_FLAG)) return;
  try { fullscreenProbe = makeForegroundFullscreenProbe(); } catch (error) {
    console.warn('[desktop-nest] 全屏检测初始化失败', error.message);
  }
  if (fullscreenProbe) {
    updateFullscreen();
    fullscreenTimer = setInterval(updateFullscreen, 350);
    fullscreenTimer.unref();
  }
}

function toggleVisible() {
  manualPetVisible = !manualPetVisible;
  updateFullscreen();
}

function buildTray() {
  if (tray) {
    tray.destroy();
    tray = null;
  }
  let icon = nativeImage.createFromPath(ARIA_ICON);
  if (icon.isEmpty()) icon = nativeImage.createEmpty();

  tray = new Tray(icon);
  tray.setToolTip('Aria小猫咪 · 双击打开设置');

  const menu = Menu.buildFromTemplate([
    { label: '显示 / 隐藏', click: toggleVisible },
    { type: 'separator' },
    { label: '演一次 · 扑蝶', click: () => send('pounce') },
    { label: '喂饭', click: () => send('feed') },
    { label: '让它睡一会儿', click: () => send('sleep') },
    { label: '摸摸它', click: () => send('pet') },
    { label: '二丫和黑猫贴贴', click: () => send('cuddle') },
    {
      label: '贴贴暗号',
      submenu: Array.from(CUDDLE_SIGNALS, ([signal, label]) => ({
        label,
        click: () => trySendCuddle(false, signal),
      })),
    },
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
  tray.on('double-click', openSettings);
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
    if (settingsWin.isMinimized()) settingsWin.restore();
    if (settingsWin.isVisible()) settingsWin.focus();
    return;
  }

  settingsWin = new BrowserWindow({
    width: 440,
    height: 680,
    minWidth: 360,
    minHeight: 440,
    resizable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: 'Aria小猫咪 · 设置',
    icon: ARIA_ICON,
    backgroundColor: '#fbf5ed',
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

ipcMain.on('interactive', (event, on) => {
  if (!isDesktopPetSender(event)) return;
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

ipcMain.on('desktop-open-settings', (event) => {
  if (isDesktopPetSender(event)) openSettings();
});

ipcMain.handle('desktop-pointer', (event) => {
  if (!isDesktopPetSender(event)) throw new Error('只能从桌面猫主窗口读取指针位置');
  const p = screen.getCursorScreenPoint();
  const bounds = win.getContentBounds();
  return { x: p.x - bounds.x, y: p.y - bounds.y };
});

ipcMain.on('opacity', (_e, v) => {
  if (!win || win.isDestroyed()) return;
  win.setOpacity(Math.max(0.2, Math.min(1, Number(v) || 1)));
});

ipcMain.handle('get-pet-settings', (event) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents ||
    event.senderFrame !== win.webContents.mainFrame) {
    throw new Error('只能从桌面猫主窗口读取外观设置');
  }
  return { scale: settings.scale, mute: settings.mute, ...(settings.nest ? { nest: settings.nest, nestOccupied: settings.nestOccupied } : {}) };
});

ipcMain.on('desktop-nest-place', (event, value, occupied = true) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame) return;
  const nest = normalizeNest(value);
  if (!nest || typeof occupied !== 'boolean') return;
  settings.nest = nest;
  settings.nestOccupied = occupied;
  saveSettings();
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('cmd', { cmd: 'settings', value: { nest } });
});

// Feedback is a separate, fixed service; never send pair credentials, settings,
// installation identifiers or anything except the explicitly typed text and
// a fresh random idempotency ID. Only the Settings main frame may submit.
ipcMain.handle('feedback-submit', async (event, rawText) => {
  if (!isSettingsSender(event) || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('只能从设置窗口提交建议');
  }
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  if (!text || text.length > FEEDBACK_MAX_LENGTH || /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(text)) return { status: 'invalid' };
  if (feedbackInFlight) return { status: 'busy' };
  if (feedbackLastSent && Date.now() - feedbackLastSent < 10_000) return { status: 'slow-down' };
  if (!pendingFeedback || pendingFeedback.text !== text) {
    pendingFeedback = { text, requestId: randomBytes(16).toString('hex') };
  }
  const request = pendingFeedback;
  feedbackInFlight = true;
  try {
    const response = await fetch(FEEDBACK_URL, {
      method: 'POST', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(request), signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 429) return { status: 'limited' };
    const receipt = await response.json().catch(() => ({}));
    if (!response.ok || receipt.accepted !== true || receipt.requestId !== request.requestId) {
      return { status: 'unconfirmed' };
    }
    pendingFeedback = null;
    feedbackLastSent = Date.now();
    return { status: 'received' };
  } catch {
    // A request could have reached the service even if its receipt was lost.
    // Keep the same random ID for an unchanged draft on retry.
    return { status: 'unconfirmed' };
  } finally {
    feedbackInFlight = false;
  }
});

ipcMain.handle('get-settings', (event) => {
  if (!isSettingsSender(event)) throw new Error('只能从设置窗口读取设置');
  return {
    ...settings,
    packaged: app.isPackaged,
    version: app.getVersion(),
    loginItemActive: loginItemEnabled(),
    isolatedTrial: app.isPackaged && process.argv.includes(ISOLATED_TEST_FLAG),
    update: { ...update },
    relay: cuddleSnapshot(),
  };
});

ipcMain.on('cuddle-relay-ready', (event) => {
  if (win && !win.isDestroyed() && event.sender === win.webContents) sendCuddleRelayConfig();
});

ipcMain.on('cuddle-relay-state', (event, value = {}) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
  if (!cuddleCredential) {
    setCuddleStatus('unpaired', { peerOnline: false });
    return;
  }
  const allowed = new Set(['connecting', 'connected', 'offline', 'error']);
  if (!allowed.has(value.status)) return;
  if (value.status !== 'connected') cuddleRelayDisplayReceipts = false;
  if (typeof value.displayReceipts === 'boolean') cuddleRelayDisplayReceipts = value.displayReceipts;
  if (typeof value.pairComplete === 'boolean') {
    updateCuddlePairState(value.pairComplete, value.inviteExpiresAt);
  }
  if (Number.isSafeInteger(value.used) && Number.isSafeInteger(value.limit)) updateCuddleEntitlement(value);
  setCuddleStatus(value.status, { peerOnline: value.peerOnline, error: value.error });
});

ipcMain.on('cuddle-relay-entitlement', (event, value = {}) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
  updateCuddleEntitlement(value);
});

ipcMain.on('cuddle-relay-revoked', (event) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
  clearCuddleCredential();
  saveSettings();
});

ipcMain.on('cuddle-relay-event', (event, value = {}) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
  if (value.type !== 'cuddle' || typeof value.id !== 'string' || !/^[a-f0-9]{24}$/.test(value.id)) return;
  const sentAt = Number(value.sentAt);
  if (!Number.isFinite(sentAt) || Date.now() - sentAt > 30_000 || sentAt - Date.now() > 5_000) return;
  if (!canDisplayCuddle() || displayReceipts.size >= 8) {
    win.webContents.send('cuddle-relay-send', { type: 'cuddle-not-rendered', id: value.id });
    return;
  }
  if (displayReceipts.has(value.id)) return;
  // The relay owns the authoritative expiry; local timer is elapsed time, not remote wall-clock time.
  displayReceipts.set(value.id, { timer: setTimeout(() => completeDisplayReceipt(value.id, false), RECEIPT_TTL_MS) });
  const signal = CUDDLE_SIGNALS.has(value.signal) ? value.signal : null;
  send('remote-cuddle', { id: value.id, sentAt, ...(signal ? { signal } : {}) });
});

let pendingCuddle = null;
function showCuddleResult(status, test = false, signal = null) {
  const value = { status, test, ...(signal ? { signal } : {}) };
  send('cuddle-result', value);
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('cmd', { cmd: 'cuddle-result', value });
}
function finishCuddle(status) {
  if (!pendingCuddle) return;
  const { timeout, test, signal } = pendingCuddle;
  clearTimeout(timeout);
  pendingCuddle = null;
  showCuddleResult(status, test, signal);
}
function trySendCuddle(test, signal = null) {
  if (signal !== null && (test || !CUDDLE_SIGNALS.has(signal))) return;
  const report = (status) => showCuddleResult(status, test, signal);
  // Unpaired, normal patting remains a local-only interaction.
  const explicit = test || signal !== null;
  if (cuddleCredential?.pairComplete !== true) { if (explicit) report('unpaired'); return; }
  if (pendingCuddle) {
    if ((test && !pendingCuddle.test) || (signal && !pendingCuddle.signal)) report('busy');
    return;
  }
  if (!settings.syncCuddles) { if (explicit) report('paused'); return; }
  if (cuddleStatus !== 'connected' || !win || win.isDestroyed()) {
    report('local-offline');
    return;
  }
  const id = randomUUID();
  const timeout = setTimeout(() => finishCuddle('unconfirmed'), 8000);
  pendingCuddle = { id, timeout, test, signal };
  report('sending');
  win.webContents.send('cuddle-relay-send', {
    type: test ? 'cuddle-test' : signal ? 'cuddle-signal' : 'cuddle',
    id,
    ...(signal ? { signal } : {}),
  });
}
ipcMain.on('send-cuddle', (event) => {
  if (win && !win.isDestroyed() && event.sender === win.webContents) trySendCuddle(false);
});
ipcMain.on('send-test-cuddle', (event) => {
  if (isSettingsSender(event) || isDesktopPetSender(event)) trySendCuddle(true);
});
ipcMain.on('send-cuddle-signal', (event, signal) => {
  const fromDesktop = win && !win.isDestroyed() && event.sender === win.webContents
    && event.senderFrame === win.webContents.mainFrame;
  if ((fromDesktop || isSettingsSender(event)) && CUDDLE_SIGNALS.has(signal)) trySendCuddle(false, signal);
});
ipcMain.on('confirm-cuddle-render', (event, id, rendered) => {
  if (!isDesktopPetSender(event) || typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) return;
  completeDisplayReceipt(id, rendered === true);
});
ipcMain.on('cuddle-relay-result', (event, value = {}) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents || !pendingCuddle || value.id !== pendingCuddle.id) return;
  if (['received','peer-offline','local-offline','limit','busy','unpaired','test-used','peer-upgrade','forwarded','not-rendered'].includes(value.status)) {
    finishCuddle(value.status === 'received' && !cuddleRelayDisplayReceipts ? 'forwarded' : value.status);
  }
});

async function createCuddleInvite(rawUrl) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows 安全存储不可用，无法安全保存贴贴配对凭据');

  if (cuddleCredential?.pairComplete === true) {
    throw new Error('对方已经加入配对；如需换人，请先解除配对');
  }

  const baseUrl = cuddleCredential?.relayUrl || relayUrl(rawUrl);
  try {
    if (cuddleCredential) {
      try {
        const { pairId, deviceToken } = cuddleCredential;
        const refreshed = await relayPost(baseUrl, '/v1/pair/refresh', { pairId, deviceToken });
        // 刷新只换邀请码；中继不会再次返回已保存在本机的设备凭据。
        if (refreshed?.pairId !== pairId) throw new Error('中继服务返回的配对编号不匹配');
        const result = validatePairCredentials({ ...refreshed, deviceToken }, true);
        saveCuddleCredential({
          ...cuddleCredential,
          inviteCode: result.inviteCode,
          inviteExpiresAt: result.inviteExpiresAt,
          pairComplete: false,
        });
        return { inviteText: cuddleSnapshot().inviteText, relay: cuddleSnapshot() };
      } catch (error) {
        if (error.status === 409) {
          updateCuddlePairState(true, null);
          return { inviteText: '', relay: cuddleSnapshot() };
        }
        throw error;
      }
    }

    const newRelayUrl = relayUrl(rawUrl);
    const result = validatePairCredentials(await relayPost(newRelayUrl, '/v1/pair/create', {
      installationId: getInstallationId(),
    }), true);
    saveCuddleCredential({
      relayUrl: newRelayUrl,
      pairId: result.pairId,
      deviceToken: result.deviceToken,
      inviteCode: result.inviteCode,
      inviteExpiresAt: result.inviteExpiresAt,
      pairComplete: false,
    });
    setCuddleStatus('connecting');
    sendCuddleRelayConfig();
    return { inviteText: cuddleSnapshot().inviteText, relay: cuddleSnapshot() };
  } catch (error) {
    const message = error.name === 'TimeoutError'
      ? '连接 Cloudflare 超时，请检查网络后重试'
      : error.message || '创建邀请失败';
    setCuddleStatus('error', { error: message });
    throw new Error(message);
  }
}

let inviteAction = null;
async function withInviteAction(fn) {
  if (inviteAction) return { status: 'busy' };
  inviteAction = Promise.resolve().then(fn);
  try { return await inviteAction; } finally { inviteAction = null; }
}
function isDesktopPetSender(event) {
  return !!win && !win.isDestroyed() && event.sender === win.webContents
    && event.senderFrame === win.webContents.mainFrame;
}

ipcMain.handle('cuddle-create-invite', async (event, rawUrl) => {
  if (!isSettingsSender(event)) throw new Error('只能从设置窗口创建配对邀请');
  const value = await withInviteAction(() => createCuddleInvite(rawUrl));
  if (value.status === 'busy') throw new Error('正在准备配对邀请，请稍后再试');
  return value;
});

ipcMain.handle('desktop-invite-state', (event) => {
  if (!isDesktopPetSender(event)) throw new Error('只能从桌面猫读取邀请状态');
  return { paired: cuddleCredential?.pairComplete === true };
});

ipcMain.handle('desktop-copy-pair-invite', async (event) => {
  if (!isDesktopPetSender(event)) throw new Error('只能从桌面猫复制配对邀请');
  return withInviteAction(async () => {
    if (cuddleCredential?.pairComplete === true) return { status: 'paired' };
    // Repeated taps copy the same valid invitation. Renewing it early would
    // invalidate the code that might already be on its way to the other user.
    let text = cuddleSnapshot().inviteText;
    if (!text) {
      try {
        await createCuddleInvite(DEFAULT_CUDDLE_RELAY_URL);
      } catch {
        return { status: 'create-failed' };
      }
      if (cuddleCredential?.pairComplete === true) return { status: 'paired' };
      text = cuddleSnapshot().inviteText;
    }
    if (!text) return { status: 'create-failed' };
    try { clipboard.writeText(text); }
    catch { return { status: 'copy-failed' }; }
    return { status: 'copied' };
  });
});

async function joinCuddleInvite(rawInvite, fromDesktop = false) {
  if (typeof rawInvite !== 'string' || rawInvite.length > 2048) throw new Error('邀请太长或格式不对，请重新复制完整邀请');
  const value = await withInviteAction(async () => {
    if (cuddleCredential?.pairComplete === true) throw new Error('已经配对；请先解除当前配对');
    if (cuddleCredential) throw new Error('你已发出邀请。请让 TA 接受，或先在设置里取消自己的邀请');
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows 安全存储不可用，无法安全保存贴贴配对凭据');
    const { rawUrl, inviteCode } = parseCuddleInvite(rawInvite, settings.cuddleRelayUrl);
    const baseUrl = relayUrl(rawUrl);
    // Avoid contacting an unexpected relay copied into the desktop overlay.
    // The Settings window still supports intentionally configured relays.
    if (fromDesktop && baseUrl !== relayUrl(settings.cuddleRelayUrl)) {
      throw new Error('邀请使用了其他中继，请到设置中确认后再加入');
    }
    try {
      const result = validatePairCredentials(await relayPost(baseUrl, '/v1/pair/join', {
        inviteCode,
        installationId: getInstallationId(),
      }));
      saveCuddleCredential({ relayUrl: baseUrl, pairId: result.pairId, deviceToken: result.deviceToken, pairComplete: true });
      setCuddleStatus('connecting');
      sendCuddleRelayConfig();
      return fromDesktop ? { paired: true } : { relay: cuddleSnapshot() };
    } catch (error) {
      setCuddleStatus('error', { error: error.message });
      throw error;
    }
  });
  if (value.status === 'busy') throw new Error('正在准备配对邀请，请稍后再试');
  return value;
}

ipcMain.handle('cuddle-join-invite', (event, rawInvite) => {
  if (!isSettingsSender(event)) throw new Error('只能从设置窗口加入配对');
  return joinCuddleInvite(rawInvite);
});

ipcMain.handle('desktop-join-pair-invite', (event, rawInvite) => {
  if (!isDesktopPetSender(event)) throw new Error('只能从桌面猫加入配对');
  return joinCuddleInvite(rawInvite, true);
});

ipcMain.handle('cuddle-unlink', async (event) => {
  if (!isSettingsSender(event)) throw new Error('只能从设置窗口解除配对');
  const value = await withInviteAction(async () => {
    if (!cuddleCredential) return cuddleSnapshot();
    try {
      await relayPost(cuddleCredential.relayUrl, '/v1/pair/revoke', {
        pairId: cuddleCredential.pairId,
        deviceToken: cuddleCredential.deviceToken,
      });
    } catch (error) {
      if (![403, 404].includes(error.status)) throw error;
    }
    clearCuddleCredential();
    saveSettings();
    return cuddleSnapshot();
  });
  if (value.status === 'busy') throw new Error('正在准备配对邀请，请稍后再试');
  return value;
});

ipcMain.handle('cuddle-redeem-code', async (event, rawCode) => {
  if (!isSettingsSender(event)) throw new Error('只能从设置窗口兑换验证码');
  if (!cuddleCredential || cuddleCredential.pairComplete !== true) throw new Error('请先完成两台设备的配对');
  const code = String(rawCode || '').trim();
  if (code.length < 7 || code.length > 128) throw new Error('请输入有效的验证码');
  const result = await relayPost(cuddleCredential.relayUrl, '/v1/license/redeem', {
    pairId: cuddleCredential.pairId,
    deviceToken: cuddleCredential.deviceToken,
    code,
  });
  updateCuddleEntitlement(result.entitlement || {});
  return cuddleSnapshot();
});

ipcMain.handle('copy-text', (event, value) => {
  if (!isSettingsSender(event)) throw new Error('只能从设置窗口复制邀请');
  clipboard.writeText(String(value || '').slice(0, 4000));
  return true;
});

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
    case 'syncCuddles':
      settings.syncCuddles = !!value;
      saveSettings();
      sendCuddleRelayConfig();
      break;
    case 'checkUpdate':
      checkForUpdates(true);
      break;
    case 'installUpdate':
      installUpdate();
      break;
    case 'visible':
      manualPetVisible = !!value;
      updateFullscreen();
      break;
    case 'hideWhenFullscreen':
      if (!isSettingsSender(_e)) throw new Error('只能从设置窗口修改全屏隐藏');
      settings.hideWhenFullscreen = !!value;
      saveSettings();
      updateFullscreen();
      break;
    case 'resetNest':
      if (!isSettingsSender(_e)) throw new Error('只能从设置窗口重置猫窝');
      settings.nest = null;
      settings.nestOccupied = true;
      saveSettings();
      send('desktop-nest-reset');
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
    isolatedTrial: app.isPackaged && process.argv.includes(ISOLATED_TEST_FLAG),
    update: { ...update },
    relay: cuddleSnapshot(),
  };
});

ipcMain.on('quit', () => {
  quitting = true;
  app.quit();
});

let pendingSettingsLaunch = false;
app.on('second-instance', (_event, args) => {
  if (isBackgroundLaunch(args)) return;
  if (app.isReady()) openSettings();
  else pendingSettingsLaunch = true;
});

app.whenReady().then(() => {
  loadSettings();
  loadCuddleCredential();
  startFullscreenWatch();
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

  // 双击桌面或开始菜单快捷方式会打开设置；开机自启和更新重启不打扰。
  if (pendingSettingsLaunch || process.env.ARIA_DEBUG_SETTINGS ||
      (app.isPackaged && !isBackgroundLaunch(process.argv))) {
    pendingSettingsLaunch = false;
    openSettings();
  }
});

app.on('before-quit', () => {
  if (fullscreenTimer) clearInterval(fullscreenTimer);
  quitting = true;
});

app.on('window-all-closed', () => {
  app.quit();
});
