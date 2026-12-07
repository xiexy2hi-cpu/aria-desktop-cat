const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  setInteractive: (on) => ipcRenderer.send('interactive', !!on),
  setOpacity: (v) => ipcRenderer.send('opacity', v),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSetting: (key, value) => ipcRenderer.invoke('set-setting', key, value),
  onCommand: (cb) => ipcRenderer.on('cmd', (_e, payload) => cb(payload)),
  quit: () => ipcRenderer.send('quit'),
});
