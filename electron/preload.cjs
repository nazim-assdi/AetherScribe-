const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("aetherDesktop", Object.freeze({
  saveDocx: (fileName, bytes) => ipcRenderer.invoke("aetherscribe:save-docx", fileName, bytes),
  savePdf: (fileName, bytes) => ipcRenderer.invoke("aetherscribe:save-pdf", fileName, bytes),
  getApiKeyStatus: () => ipcRenderer.invoke("aetherscribe:key-status"),
  saveApiKey: (apiKey) => ipcRenderer.invoke("aetherscribe:key-save", apiKey),
  clearApiKey: () => ipcRenderer.invoke("aetherscribe:key-clear")
}));
