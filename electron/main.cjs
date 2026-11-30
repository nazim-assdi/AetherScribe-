const { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');

app.setName('aetherscribe');

let mainWindow;

const encryptedKeyPath = () => path.join(app.getPath('userData'), 'gemini-api-key.enc');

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

ipcMain.handle('aetherscribe:key:get', async (event) => {
  assertTrustedKeyStoreSender(event);
  ensureSecureStorage();
  try {
    const encrypted = await fs.readFile(encryptedKeyPath(), 'utf8');
    return safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
  } catch (error) {
    if (error && error.code === 'ENOENT') return null;
    throw new Error('The saved API key could not be read from secure storage.');
  }
});

ipcMain.handle('aetherscribe:key:set', async (event, value) => {
  assertTrustedKeyStoreSender(event);
  ensureSecureStorage();
  if (typeof value !== 'string' || value.trim().length < 20 || value.trim().length > 256) {
    throw new Error('Enter a valid Gemini API key.');
  }
  const encrypted = safeStorage.encryptString(value.trim()).toString('base64');
  const target = encryptedKeyPath();
  const temporary = target + '.tmp';
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(temporary, encrypted, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(temporary, target);
  return true;
});

ipcMain.handle('aetherscribe:key:remove', async (event) => {
  assertTrustedKeyStoreSender(event);
  try {
    await fs.unlink(encryptedKeyPath());
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw new Error('The saved API key could not be removed.');
  }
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
    if (url.startsWith('https://aistudio.google.com/') || url.startsWith('https://ai.google.dev/')) {
      void shell.openExternal(url);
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
