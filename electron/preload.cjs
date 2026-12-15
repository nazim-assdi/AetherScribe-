const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("aetherDesktop", Object.freeze({
  getApiKeyStatus: () => ipcRenderer.invoke("aetherscribe:key-status"),
  saveApiKey: (apiKey) => ipcRenderer.invoke("aetherscribe:key-save", apiKey),
  clearApiKey: () => ipcRenderer.invoke("aetherscribe:key-clear")
}));
