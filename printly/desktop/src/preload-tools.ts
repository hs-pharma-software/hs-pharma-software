import { contextBridge, ipcRenderer, webUtils } from "electron";

/** The Tools page gets these actions and nothing else of the computer. */
const actions = ["info", "chooseFolder", "openFolder", "showFile", "fetchUrl", "save", "scanners", "scan", "htmlToPdf", "printers", "print", "printerSettings", "wordToPdf", "fontList", "fontFile", "fontFind"];
contextBridge.exposeInMainWorld("tools", {
  ...Object.fromEntries(actions.map((name) => [name, (value?: unknown) => ipcRenderer.invoke(`tools:${name}`, value)])),
  /** Where a file the person chose or dropped lives. */
  pathOf: (file: File) => webUtils.getPathForFile(file),
});
