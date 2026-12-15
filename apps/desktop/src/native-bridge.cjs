// Main-process side of the native audio engine: owns the worker, relays IPC.
const { ipcMain, BrowserWindow } = require("electron");
const { Worker } = require("node:worker_threads");
const path = require("node:path");

let worker = null;
let nextId = 1;
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(path.join(__dirname, "native-audio.cjs"));
  worker.on("message", (msg) => {
    if (msg.type === "reply") {
      const p = pending.get(msg.reqId);
      if (!p) return;
      pending.delete(msg.reqId);
      if (msg.error) p.reject(new Error(msg.error));
      else p.resolve(msg.result);
    } else if (msg.type === "status") {
      for (const win of BrowserWindow.getAllWindows()) win.webContents.send("native:status", msg.status);
    }
  });
  worker.on("error", (err) => {
    for (const p of pending.values()) p.reject(err);
    pending.clear();
    worker = null;
  });
  worker.on("exit", () => { worker = null; });
  return worker;
}

function request(type, extra = {}, timeoutMs = 10000) {
  const reqId = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(reqId, { resolve, reject });
    getWorker().postMessage({ type, reqId, ...extra });
    setTimeout(() => {
      if (pending.delete(reqId)) reject(new Error(`native audio: ${type} timed out`));
    }, timeoutMs);
  });
}

function registerNativeAudio() {
  ipcMain.handle("native:list", () => request("list"));
  ipcMain.handle("native:start", (_e, options) => request("start", { options }));
  ipcMain.handle("native:stop", () => request("stop"));
  ipcMain.handle("native:measure", () => request("measure", {}, 5000));
  ipcMain.on("native:cmd", (_e, cmd) => getWorker().postMessage({ type: "cmd", cmd }));
}

async function shutdownNativeAudio() {
  if (!worker) return;
  try { await request("stop", {}, 2000); } catch { /* ignore */ }
  await worker.terminate();
}

module.exports = { registerNativeAudio, shutdownNativeAudio, request };
