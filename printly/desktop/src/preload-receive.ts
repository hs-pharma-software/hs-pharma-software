import { contextBridge, ipcRenderer } from "electron";

/** The floating "Receive from Mobile" window: pair a phone, see who is connected, and accept or reject what arrives. Nothing else. */
const actions = ["state", "enable", "pair", "release", "reject", "revoke", "close"];
contextBridge.exposeInMainWorld("receive", Object.fromEntries(actions.map((name) => [name, (value?: unknown) => ipcRenderer.invoke(`recv:${name}`, value)])));
