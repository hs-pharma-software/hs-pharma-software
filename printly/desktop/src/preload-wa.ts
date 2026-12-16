import { contextBridge, ipcRenderer } from "electron";

/** The bar above WhatsApp can close the panel or reload WhatsApp. Nothing else. */
contextBridge.exposeInMainWorld("waHead", {
  close: () => ipcRenderer.invoke("wa:head", "close"),
  reload: () => ipcRenderer.invoke("wa:head", "reload"),
});
