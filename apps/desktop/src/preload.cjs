const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("lveDesktop", {
  isDesktop: true,
  platform: process.platform,
  versions: { electron: process.versions.electron, chrome: process.versions.chrome },
  openExternal: (url) => ipcRenderer.send("open-external", url),
  saveFile: (name, data) => ipcRenderer.invoke("save-file", name, data),
  // Native low-latency audio (RtAudio: ASIO / WASAPI / DirectSound) in a main-process worker.
  native: {
    list: () => ipcRenderer.invoke("native:list"),
    start: (options) => ipcRenderer.invoke("native:start", options),
    stop: () => ipcRenderer.invoke("native:stop"),
    measure: () => ipcRenderer.invoke("native:measure"),
    send: (cmd) => ipcRenderer.send("native:cmd", cmd),
    onStatus: (fn) => {
      const h = (_e, s) => fn(s);
      ipcRenderer.on("native:status", h);
      return () => ipcRenderer.removeListener("native:status", h);
    },
  },
});
