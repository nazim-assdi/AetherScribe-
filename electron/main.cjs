const { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');

app.setName('aetherscribe');

let mainWindow;

const encryptedKeysPath = () => path.join(app.getPath('userData'), 'ai-provider-keys.enc.json');
const legacyGeminiKeyPath = () => path.join(app.getPath('userData'), 'gemini-api-key.enc');
const allowedProviders = new Set(['deepseek', 'gemini', 'openai']);
async function readEncryptedKeys() {
  try {
    const encoded = await fs.readFile(encryptedKeysPath(), 'utf8');
    const encryptedMap = JSON.parse(encoded);
    const keys = {};
    for (const provider of allowedProviders) {
      if (typeof encryptedMap?.[provider] === 'string') keys[provider] = safeStorage.decryptString(Buffer.from(encryptedMap[provider], 'base64'));
    }
    return keys;
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw new Error('Saved AI provider keys could not be read from secure storage.');
  }
  try {
    const legacy = await fs.readFile(legacyGeminiKeyPath(), 'utf8');
    const gemini = safeStorage.decryptString(Buffer.from(legacy, 'base64'));
    const keys = gemini ? { gemini } : {};
    if (gemini) await writeEncryptedKeys(keys);
    await fs.unlink(legacyGeminiKeyPath()).catch(() => {});
    return keys;
  } catch (error) {
    if (error && error.code === 'ENOENT') return {};
    throw new Error('The previous Gemini API key could not be migrated securely.');
  }
}
async function writeEncryptedKeys(keys) {
  const encryptedMap = {};
  for (const provider of allowedProviders) {
    const value = typeof keys[provider] === 'string' ? keys[provider].trim() : '';
    if (value) encryptedMap[provider] = safeStorage.encryptString(value).toString('base64');
  }
  const target = encryptedKeysPath();
  if (!Object.keys(encryptedMap).length) {
    await fs.unlink(target).catch((error) => { if (!error || error.code !== 'ENOENT') throw error; });
    return;
  }
  const temporary = target + '.tmp';
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(temporary, JSON.stringify(encryptedMap), { encoding: 'utf8', mode: 0o600 });
  await fs.rename(temporary, target);
}

function assertTrustedKeyStoreSender(event) {
  const senderUrl = event.senderFrame?.url || '';
  if (senderUrl !== 'http://127.0.0.1:4179' && !senderUrl.startsWith('http://127.0.0.1:4179/')) {
    throw new Error('API key storage is available only to the local AetherScribe window.');
  }
}

function ensureSecureStorage() {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('Windows secure storage is unavailable. The API key was not saved.');
  }
}

ipcMain.handle('aetherscribe:keys:get', async (event) => {
  assertTrustedKeyStoreSender(event);
  ensureSecureStorage();
  return readEncryptedKeys();
});
ipcMain.handle('aetherscribe:key:set', async (event, provider, value) => {
  assertTrustedKeyStoreSender(event);
  ensureSecureStorage();
  if (!allowedProviders.has(provider)) throw new Error('Unsupported AI provider.');
  if (typeof value !== 'string' || value.trim().length < 8 || value.trim().length > 512) throw new Error('Enter a valid provider API key.');
  const keys = await readEncryptedKeys();
  keys[provider] = value.trim();
  await writeEncryptedKeys(keys);
  return true;
});
ipcMain.handle('aetherscribe:key:remove', async (event, provider) => {
  assertTrustedKeyStoreSender(event);
  ensureSecureStorage();
  if (!allowedProviders.has(provider)) throw new Error('Unsupported AI provider.');
  const keys = await readEncryptedKeys();
  delete keys[provider];
  await writeEncryptedKeys(keys);
  return true;
});

async function waitForServer(url, attempts = 60) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error('AetherScribe local server did not start in time.');
}

async function createWindow() {
  process.env.NODE_ENV = 'production';
  process.env.AETHERSCRIBE_DIST_DIR = path.join(app.getAppPath(), 'dist');
  process.env.PORT = '4179';
  process.env.HOST = '127.0.0.1';
  const serverPath = path.join(app.getAppPath(), 'dist-server', 'server.js');
  await import(pathToFileURL(serverPath).href);
  await waitForServer('http://127.0.0.1:4179/api/health');

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: '#18181b',
    title: 'AetherScribe',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const target = new URL(url);
      const isDeepSeekChat = target.protocol === 'https:' && target.hostname === 'chat.deepseek.com';
      const isGoogleAI = target.protocol === 'https:' &&
        (target.hostname === 'aistudio.google.com' || target.hostname === 'ai.google.dev');
      if (isDeepSeekChat || isGoogleAI) void shell.openExternal(target.href);
    } catch {
      // Reject malformed or non-HTTPS popup destinations.
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('http://127.0.0.1:4179/')) event.preventDefault();
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  await mainWindow.loadURL('http://127.0.0.1:4179');
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(createWindow).catch(async (error) => {
    console.error(error);
    await dialog.showMessageBox({
      type: 'error',
      title: 'AetherScribe could not start',
      message: error.message || 'The desktop studio failed to start.',
      detail: 'Check your installation and try again.'
    });
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow().catch(console.error);
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
