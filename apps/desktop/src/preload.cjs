const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("lveDesktop", {
  isDesktop: true,
  platform: process.platform,
  versions: { electron: process.versions.electron, chrome: process.versions.chrome },
  openExternal: (url) => ipcRenderer.send("open-external", url),
  saveFile: (name, data) => ipcRenderer.invoke("save-file", name, data),
});
