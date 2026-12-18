import { contextBridge, ipcRenderer } from "electron";

/** The bar above WhatsApp can close the panel, reload WhatsApp or make the panel wider. Nothing else. */
contextBridge.exposeInMainWorld("waHead", {
  close: () => ipcRenderer.invoke("wa:head", "close"),
  reload: () => ipcRenderer.invoke("wa:head", "reload"),
  wide: () => ipcRenderer.invoke("wa:head", "wide"),
  onWide: (cb: (on: boolean) => void) => { ipcRenderer.on("wa:wide", (_e, on) => cb(!!on)); },
});
