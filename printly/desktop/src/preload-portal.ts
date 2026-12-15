import { contextBridge, ipcRenderer } from "electron";

/** The shop's portal may open one of the app's tools, print a file it has edited, and turn a Word file into a PDF. Nothing else. */
contextBridge.exposeInMainWorld("printleyShop", {
  openTool: (id: string) => ipcRenderer.invoke("portal:openTool", id),
  printers: () => ipcRenderer.invoke("portal:studio", "printers"),
  print: (job: unknown) => ipcRenderer.invoke("portal:studio", "print", job),
  wordToPdf: (file: unknown) => ipcRenderer.invoke("portal:studio", "wordToPdf", file),
});
