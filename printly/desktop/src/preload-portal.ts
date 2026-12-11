import { contextBridge, ipcRenderer } from "electron";

/** The shop's portal may open one of the app's tools, and nothing else. */
contextBridge.exposeInMainWorld("printleyShop", { openTool: (id: string) => ipcRenderer.invoke("portal:openTool", id) });
