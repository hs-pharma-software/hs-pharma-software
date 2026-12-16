import { contextBridge, ipcRenderer } from "electron";

/** The page gets these actions and nothing else of the computer. */
const actions = ["state", "connect", "disconnect", "save", "dialog", "test", "orders", "startWithWindows", "getRenderer", "tools", "studio", "lanState", "lanSet", "lanPair", "lanRevoke", "lanRelease", "lanPaidCash", "lanReject", "lanMarkPrinted", "lanFirewall"];
contextBridge.exposeInMainWorld(
  "printley",
  Object.fromEntries(actions.map((name) => [name, (value?: unknown) => ipcRenderer.invoke(name, value)])),
);
