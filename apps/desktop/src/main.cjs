// Electron main process: serves the bundled web build (never a remote URL) through the
// privileged app:// scheme, so AudioWorklet modules, workers and fetch work as on https.
const { app, BrowserWindow, protocol, net, ipcMain, shell, dialog, session, Menu } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const { pathToFileURL } = require("node:url");
const { showSplash } = require("./splash.cjs");
const { registerNativeAudio, shutdownNativeAudio } = require("./native-bridge.cjs");

const APP_NAME = "Live Voice Enhancer";
const WEB_DIR = app.isPackaged
  ? path.join(process.resourcesPath, "web")
  : path.join(__dirname, "..", "..", "web", "dist");

// Low-latency audio: no Chromium output buffer padding, no throttling in the background.
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("enable-features", "AudioWorkletRealtimeThread");

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

app.setName(APP_NAME);
if (process.platform === "win32") app.setAppUserModelId("fr.popuri.live-voice-enhancer");

function registerAppProtocol() {
  protocol.handle("app", async (request) => {
    const url = new URL(request.url);
    let rel = decodeURIComponent(url.pathname);
    if (rel === "/" || rel === "") rel = "/index.html";
    const file = path.normalize(path.join(WEB_DIR, rel));
    if (!file.startsWith(WEB_DIR)) return new Response("Forbidden", { status: 403 });
    const res = await net.fetch(pathToFileURL(file).toString());
    // Cross-origin isolation (SharedArrayBuffer, precise timers) for the audio thread.
    const headers = new Headers(res.headers);
    headers.set("Cross-Origin-Opener-Policy", "same-origin");
    headers.set("Cross-Origin-Embedder-Policy", "require-corp");
    headers.set("Content-Security-Policy",
      "default-src 'self' app:; script-src 'self' app: 'wasm-unsafe-eval'; style-src 'self' app: 'unsafe-inline'; " +
      "img-src 'self' app: data: blob:; media-src 'self' app: blob:; connect-src 'self' app: https://popuri.com https://popuri.fr; " +
      "font-src 'self' app: data:; worker-src 'self' app: blob:");
    return new Response(res.body, { status: res.status, headers });
  });
}

function createWindow() {
  const icon = path.join(__dirname, "..", "build", "icon.png");
  const splash = showSplash({ appName: APP_NAME, icon });
  const win = new BrowserWindow({
    icon,
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: "#111111",
    title: APP_NAME,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.once("ready-to-show", () => splash.handOver(win));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("app://")) {
      e.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
  win.loadURL("app://lve/index.html");
  if (process.env.LVE_LATENCY_TEST) {
    win.webContents.once("did-finish-load", async () => {
      await require("./latency-test.cjs")(win);
      app.quit();
    });
  }
  return win;
}

ipcMain.on("open-external", (_e, url) => {
  if (typeof url === "string" && /^https?:\/\//.test(url)) shell.openExternal(url);
});

ipcMain.handle("save-file", async (e, name, data) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const ext = path.extname(name).slice(1) || "wav";
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath("music"), path.basename(name)),
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
  });
  if (canceled || !filePath) return null;
  await fs.writeFile(filePath, Buffer.from(data));
  return filePath;
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  registerAppProtocol();
  registerNativeAudio();
  // Microphone and output-device selection are what this app is for; deny everything else.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(["media", "speaker-selection", "audioCapture"].includes(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
    ["media", "speaker-selection", "audioCapture"].includes(permission));
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("before-quit", () => { shutdownNativeAudio(); });

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
