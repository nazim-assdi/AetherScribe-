const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aetherSecureStore', Object.freeze({
  getApiKey: () => ipcRenderer.invoke('aetherscribe:key:get'),
  setApiKey: (key) => ipcRenderer.invoke('aetherscribe:key:set', key),
  removeApiKey: () => ipcRenderer.invoke('aetherscribe:key:remove')
}));
