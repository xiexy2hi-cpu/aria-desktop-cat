const { contextBridge, ipcRenderer } = require('electron');

let relaySocket = null;
let relayConfig = null;
let retryTimer = null;
let retryCount = 0;
let relayStopped = true;
let relayPeerOnline = false;

function reportRelayState(status, peerOnline = relayPeerOnline, error = '', pairInfo = null) {
  relayPeerOnline = !!peerOnline;
  const value = { status, peerOnline: relayPeerOnline, error: String(error || '') };
  if (typeof pairInfo?.displayReceipts === 'boolean') value.displayReceipts = pairInfo.displayReceipts;
  if (pairInfo && typeof pairInfo.pairComplete === 'boolean') {
    value.pairComplete = pairInfo.pairComplete;
    value.inviteExpiresAt = Number.isSafeInteger(pairInfo.inviteExpiresAt) ? pairInfo.inviteExpiresAt : null;
  }
  if (pairInfo && Number.isSafeInteger(pairInfo.used) && Number.isSafeInteger(pairInfo.limit)) {
    value.used = pairInfo.used;
    value.limit = pairInfo.limit;
    value.unlocked = pairInfo.unlocked === true;
    value.remaining = pairInfo.remaining;
  }
  ipcRenderer.send('cuddle-relay-state', value);
}

function stopRelay(clearConfig = true) {
  relayStopped = true;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  const oldSocket = relaySocket;
  relaySocket = null;
  if (oldSocket) {
    oldSocket.onclose = null;
    oldSocket.onerror = null;
    try { oldSocket.close(1000, 'client stopped'); } catch {}
  }
  if (clearConfig) relayConfig = null;
  reportRelayState('offline', false);
}

function scheduleRelayRetry() {
  if (relayStopped || !relayConfig || retryTimer) return;
  const delay = Math.min(30_000, 1_000 * (2 ** Math.min(retryCount, 5)));
  retryCount += 1;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    openRelay();
  }, delay);
}

function openRelay() {
  if (relayStopped || !relayConfig) return;
  let socket;
  try {
    const url = new URL('/v1/ws', relayConfig.relayUrl);
    url.protocol = 'wss:';
    url.searchParams.set('pair', relayConfig.pairId);
    socket = new WebSocket(url.toString());
  } catch (error) {
    reportRelayState('error', false, error && error.message);
    scheduleRelayRetry();
    return;
  }

  relaySocket = socket;
  reportRelayState('connecting', false);
  socket.onopen = () => {
    if (relaySocket !== socket) return;
    socket.send(JSON.stringify({ type: 'auth', token: relayConfig.deviceToken, receipts: true, signals: true, displayReceipts: true }));
  };
  socket.onmessage = (event) => {
    if (relaySocket !== socket) return;
    let message;
    try { message = JSON.parse(String(event.data)); } catch { return; }
    if (message.type === 'ready') {
      retryCount = 0;
      reportRelayState('connected', relayPeerOnline, '', message);
    } else if (message.type === 'peer-status') {
      reportRelayState('connected', !!message.online);
    } else if (message.type === 'pair-status' && typeof message.pairComplete === 'boolean') {
      reportRelayState('connected', relayPeerOnline, '', message);
    } else if (message.type === 'cuddle' && typeof message.id === 'string') {
      ipcRenderer.send('cuddle-relay-event', {
        type: 'cuddle',
        id: message.id,
        sentAt: Number(message.sentAt),
        signal: message.signal,
      });
    } else if (message.type === 'cuddle-result' && typeof message.id === 'string') {
      ipcRenderer.send('cuddle-relay-result', message);
    } else if (message.type === 'entitlement' || message.type === 'trial-exhausted') {
      ipcRenderer.send('cuddle-relay-entitlement', message);
    } else if (message.type === 'revoked') {
      ipcRenderer.send('cuddle-relay-revoked');
      stopRelay();
    }
  };
  socket.onerror = () => reportRelayState('offline', false);
  socket.onclose = () => {
    if (relaySocket === socket) relaySocket = null;
    reportRelayState('offline', false);
    scheduleRelayRetry();
  };
}

function connectRelay(config) {
  stopRelay();
  relayConfig = config;
  retryCount = 0;
  relayStopped = false;
  openRelay();
}

ipcRenderer.on('cuddle-relay-config', (_event, config) => {
  if (!config || typeof config.relayUrl !== 'string' || typeof config.pairId !== 'string' || typeof config.deviceToken !== 'string') {
    stopRelay();
    return;
  }
  connectRelay(config);
});

ipcRenderer.on('cuddle-relay-disconnect', () => stopRelay());
ipcRenderer.on('cuddle-relay-send', (_event, message) => {
  if (!['cuddle', 'cuddle-test', 'cuddle-signal', 'cuddle-rendered', 'cuddle-not-rendered'].includes(message?.type)) return;
  if (relaySocket?.readyState === WebSocket.OPEN) {
    try {
      relaySocket.send(JSON.stringify({
        type: message.type,
        id: String(message.id || '').slice(0, 64),
        ...(message.type === 'cuddle-signal' ? { signal: message.signal } : {}),
      }));
      return;
    } catch {}
  }
  if (message.type !== 'cuddle-rendered' && message.type !== 'cuddle-not-rendered') {
    ipcRenderer.send('cuddle-relay-result', { id: message.id, status: 'local-offline' });
  }
});
window.addEventListener('beforeunload', () => stopRelay());
ipcRenderer.send('cuddle-relay-ready');

contextBridge.exposeInMainWorld('pet', {
  setInteractive: (on) => ipcRenderer.send('interactive', !!on),
  getDesktopPointer: () => ipcRenderer.invoke('desktop-pointer'),
  openDesktopSettings: () => ipcRenderer.send('desktop-open-settings'),
  setOpacity: (v) => ipcRenderer.send('opacity', v),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  submitFeedback: (text) => ipcRenderer.invoke('feedback-submit', text),
  getDesktopInviteState: () => ipcRenderer.invoke('desktop-invite-state'),
  copyDesktopInvite: () => ipcRenderer.invoke('desktop-copy-pair-invite'),
  joinDesktopInvite: (invite) => ipcRenderer.invoke('desktop-join-pair-invite', invite),
  saveNest: (anchor, occupied = true) => ipcRenderer.send('desktop-nest-place', anchor, occupied),
  getPetSettings: () => ipcRenderer.invoke('get-pet-settings'),
  setSetting: (key, value) => ipcRenderer.invoke('set-setting', key, value),
  createCuddleInvite: (url) => ipcRenderer.invoke('cuddle-create-invite', url),
  joinCuddleInvite: (invite) => ipcRenderer.invoke('cuddle-join-invite', invite),
  unlinkCuddle: () => ipcRenderer.invoke('cuddle-unlink'),
  redeemCuddleCode: (code) => ipcRenderer.invoke('cuddle-redeem-code', code),
  copyText: (value) => ipcRenderer.invoke('copy-text', value),
  sendCuddle: () => ipcRenderer.send('send-cuddle'),
  sendTestCuddle: () => ipcRenderer.send('send-test-cuddle'),
  sendCuddleSignal: (signal) => ipcRenderer.send('send-cuddle-signal', signal),
  confirmCuddleRender: (id, rendered = true) => ipcRenderer.send('confirm-cuddle-render', id, rendered === true),
  onCommand: (cb) => ipcRenderer.on('cmd', (_e, payload) => cb(payload)),
  quit: () => ipcRenderer.send('quit'),
});
