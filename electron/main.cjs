const { app, BrowserWindow, dialog, ipcMain, nativeImage, safeStorage, shell } = require("electron");
const fs = require("node:fs/promises");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const APP_ID = "com.ntech.aetherscribe";
const KEY_FILE = "gemini-api-key.enc";
let mainWindow = null;
let appPort = null;

app.setAppUserModelId(APP_ID);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

async function keyFilePath() {
  return path.join(app.getPath("userData"), KEY_FILE);
}

async function loadSavedApiKey() {
  try {
    if (!safeStorage.isEncryptionAvailable()) return false;
    const encrypted = await fs.readFile(await keyFilePath());
    const apiKey = safeStorage.decryptString(encrypted).trim();
    if (!apiKey) return false;
    process.env.GEMINI_API_KEY = apiKey;
    return true;
  } catch (error) {
    if (error && error.code !== "ENOENT") {
      console.error("Unable to read the encrypted API-key store.");
    }
    return false;
  }
}

async function getAvailablePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (!address || typeof address === "string") {
        probe.close();
        reject(new Error("Unable to reserve a local application port."));
        return;
      }
      const port = address.port;
      probe.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function waitForServer(port, timeoutMs = 30000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const retry = () => {
      if (Date.now() - startedAt >= timeoutMs) {
        reject(new Error("AetherScribe's local service did not start. Please restart the app."));
        return;
      }
      setTimeout(check, 250);
    };
    const check = () => {
      const request = http.get(
        { hostname: "127.0.0.1", port, path: "/", timeout: 1200 },
        (response) => {
          response.resume();
          if ((response.statusCode || 500) < 500) resolve();
          else retry();
        }
      );
      request.on("error", retry);
      request.on("timeout", () => request.destroy());
    };
    check();
  });
}

function createMainWindow() {
  const appIconPath = path.join(app.getAppPath(), "assets", "aetherscribe.ico");
  const appIcon = nativeImage.createFromPath(appIconPath);

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 960,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#18181b",
    title: "AetherScribe",
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  // Set the icon explicitly on the native window as well as in BrowserWindow
  // options. This ensures Windows title-bar/taskbar rendering uses the brand ICO.
  if (!appIcon.isEmpty() && typeof mainWindow.setIcon === "function") {
    mainWindow.setIcon(appIcon);
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("mailto:")) shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    const allowedOrigin = "http://127.0.0.1:" + appPort;
    if (!url.startsWith(allowedOrigin)) event.preventDefault();
  });

  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => { mainWindow = null; });
  mainWindow.loadURL("http://127.0.0.1:" + appPort);
}


ipcMain.handle("aetherscribe:save-docx", async (_event, fileName, rawBytes) => {
  if (typeof fileName !== "string" || !fileName.trim()) {
    throw new Error("A valid document filename is required.");
  }
  const isByteArray = rawBytes instanceof Uint8Array || rawBytes instanceof ArrayBuffer;
  if (!isByteArray) {
    throw new Error("The document data is invalid. Please export the Word document again.");
  }
  const bytes = rawBytes instanceof ArrayBuffer ? Buffer.from(rawBytes) : Buffer.from(rawBytes);
  if (bytes.length < 100 || bytes.length > 250 * 1024 * 1024) {
    throw new Error("The Word document is empty or exceeds the 250 MB export limit.");
  }

  const safeName = path.basename(fileName).replace(/[<>:"/\\|?*]/g, "_").replace(/[\x00-\x1F]/g, "_");
  const suggestedName = safeName.toLowerCase().endsWith(".docx") ? safeName : safeName + ".docx";
  const saveOptions = {
    title: "Save AetherScribe Word Document",
    defaultPath: path.join(app.getPath("documents"), suggestedName),
    buttonLabel: "Save document",
    filters: [{ name: "Microsoft Word Document", extensions: ["docx"] }],
  };
  const result = mainWindow
    ? await dialog.showSaveDialog(mainWindow, saveOptions)
    : await dialog.showSaveDialog(saveOptions);
  if (result.canceled || !result.filePath) return { saved: false, canceled: true };
  await fs.writeFile(result.filePath, bytes);
  return { saved: true, canceled: false, filePath: result.filePath };
});

ipcMain.handle("aetherscribe:save-pdf", async (_event, fileName, rawBytes) => {
  if (typeof fileName !== "string" || !fileName.trim()) {
    throw new Error("A valid PDF filename is required.");
  }

  const isByteArray = rawBytes instanceof Uint8Array || rawBytes instanceof ArrayBuffer;
  if (!isByteArray) {
    throw new Error("The PDF data is invalid. Please export the PDF again.");
  }
  const pdfBytes = rawBytes instanceof ArrayBuffer ? Buffer.from(rawBytes) : Buffer.from(rawBytes);
  if (pdfBytes.length < 100 || pdfBytes.length > 150 * 1024 * 1024 ||
      pdfBytes.subarray(0, 5).toString("ascii") !== "%PDF-") {
    throw new Error("The PDF is empty, invalid, or exceeds the 150 MB export limit.");
  }

  const safeName = path.basename(fileName).replace(/[<>:"/\\|?*\\u0000-\\u001F]/g, "_");
  const suggestedName = safeName.toLowerCase().endsWith(".pdf") ? safeName : safeName + ".pdf";
  const downloadsDirectory = app.getPath("downloads");
  await fs.mkdir(downloadsDirectory, { recursive: true });

  const extension = path.extname(suggestedName) || ".pdf";
  const baseName = path.basename(suggestedName, extension);
  let destination = path.join(downloadsDirectory, suggestedName);
  let suffix = 1;
  while (true) {
    try {
      await fs.access(destination);
      destination = path.join(downloadsDirectory, baseName + " (" + suffix + ")" + extension);
      suffix += 1;
    } catch (error) {
      if (error && error.code !== "ENOENT") throw error;
      break;
    }
  }

  await fs.writeFile(destination, pdfBytes);
  return { saved: true, filePath: destination };
});

ipcMain.handle("aetherscribe:key-status", async () => {
  return { configured: await loadSavedApiKey() };
});

ipcMain.handle("aetherscribe:key-save", async (_event, rawKey) => {
  if (typeof rawKey !== "string" || rawKey.trim().length < 20) {
    throw new Error("Enter a valid Gemini API key.");
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Windows secure storage is unavailable. Restart Windows and try again.");
  }

  const apiKey = rawKey.trim();
  const encrypted = safeStorage.encryptString(apiKey);
  const destination = await keyFilePath();
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.writeFile(destination, encrypted, { mode: 0o600 });
  process.env.GEMINI_API_KEY = apiKey;
  return { configured: true };
});

ipcMain.handle("aetherscribe:key-clear", async () => {
  try {
    await fs.unlink(await keyFilePath());
  } catch (error) {
    if (!error || error.code !== "ENOENT") throw error;
  }
  delete process.env.GEMINI_API_KEY;
  return { configured: false };
});

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  try {
    process.env.NODE_ENV = "production";
    process.env.AETHERSCRIBE_HOST = "127.0.0.1";
    appPort = await getAvailablePort();
    process.env.PORT = String(appPort);
    await loadSavedApiKey();

    const serverBundle = path.join(app.getAppPath(), "server.mjs");
    await import(pathToFileURL(serverBundle).href);
    await waitForServer(appPort);
    createMainWindow();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown desktop startup error.";
    console.error("AetherScribe startup failed:", message);
    dialog.showErrorBox("AetherScribe could not start", message);
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0 && appPort) createMainWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
