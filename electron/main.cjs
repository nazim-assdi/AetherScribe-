const { app, BrowserWindow, dialog } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const dotenv = require('dotenv');

app.setName('aetherscribe');

let mainWindow;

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
  dotenv.config({ path: path.join(app.getPath('userData'), '.env') });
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
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  await mainWindow.loadURL('http://127.0.0.1:4179');
}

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
