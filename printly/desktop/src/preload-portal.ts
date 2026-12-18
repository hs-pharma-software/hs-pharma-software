import { contextBridge, ipcRenderer } from "electron";

type WaState = { open: boolean; width: number; files: number };
type WaFile = { id: string; name: string; size: number; at: number; printedAt: number | null };

/** The shop's portal may open one of the app's tools, print a file it has edited, turn a Word file into a PDF, and work with the WhatsApp panel's saved files. Nothing else. */
contextBridge.exposeInMainWorld("printleyShop", {
  /** A file finished in the Tools window, to open in Mavin PDF, Docs, Sheets or Slides. */
  onOpenFile: (cb: (f: { name: string; bytes: Uint8Array }) => void) => { ipcRenderer.on("portal:open", (_e, f) => cb(f)); },
  openTool: (id: string) => ipcRenderer.invoke("portal:openTool", id),
  printers: () => ipcRenderer.invoke("portal:studio", "printers"),
  print: (job: unknown) => ipcRenderer.invoke("portal:studio", "print", job),
  printerSettings: (name: unknown) => ipcRenderer.invoke("portal:studio", "printerSettings", name),
  wordToPdf: (file: unknown) => ipcRenderer.invoke("portal:studio", "wordToPdf", file),
  openFile: (job: unknown) => ipcRenderer.invoke("portal:file", "open", job),
  saveFile: (job: unknown) => ipcRenderer.invoke("portal:file", "save", job),
  writeFile: (job: unknown) => ipcRenderer.invoke("portal:file", "write", job),
  readFile: (job: unknown) => ipcRenderer.invoke("portal:file", "read", job),
  htmlPages: (job: unknown) => ipcRenderer.invoke("portal:studio", "htmlPages", job),
  lan: {
    state: () => ipcRenderer.invoke("portal:lan", "state"),
    release: (id: string, cash?: number) => ipcRenderer.invoke("portal:lan", "release", { id, cash }),
    paidCash: (id: string, cash: number) => ipcRenderer.invoke("portal:lan", "paidCash", { id, cash }),
    reject: (id: string) => ipcRenderer.invoke("portal:lan", "reject", id),
    markPrinted: (id: string) => ipcRenderer.invoke("portal:lan", "markPrinted", id),
    pairing: () => ipcRenderer.invoke("portal:lan", "pairing"),
  },
  whatsapp: {
    state: (): Promise<WaState> => ipcRenderer.invoke("portal:whatsapp", "state"),
    toggle: (want?: boolean): Promise<WaState> => ipcRenderer.invoke("portal:whatsapp", "toggle", want),
    files: (): Promise<WaFile[]> => ipcRenderer.invoke("portal:whatsapp", "files"),
    read: (id: string): Promise<{ name: string; bytes: Uint8Array; printedAt: number | null }> => ipcRenderer.invoke("portal:whatsapp", "read", id),
    printed: (id: string, again?: boolean): Promise<{ already: boolean; at: number }> => ipcRenderer.invoke("portal:whatsapp", "printed", { id, again: !!again }),
    remove: (id: string): Promise<void> => ipcRenderer.invoke("portal:whatsapp", "remove", id),
    onState: (cb: (s: WaState) => void) => { ipcRenderer.on("whatsapp:state", (_e, s) => cb(s)); },
    onFile: (cb: (f: WaFile) => void) => { ipcRenderer.on("whatsapp:file", (_e, f) => cb(f)); },
  },
});
