const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aetherSecureStore', Object.freeze({
  getApiKeys: () => ipcRenderer.invoke('aetherscribe:keys:get'),
  setApiKey: (provider, key) => ipcRenderer.invoke('aetherscribe:key:set', provider, key),
  removeApiKey: (provider) => ipcRenderer.invoke('aetherscribe:key:remove', provider)
}));
