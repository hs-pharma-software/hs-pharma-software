/**
 * Recent files for Mavin Office. The browser lets a page keep a "handle" to a file the person chose,
 * so a file opened or saved here can be reopened from the File screen without choosing it again
 * (the browser asks for permission once per visit). Only names and handles are kept, on this computer.
 */
import { deskFiles } from "./files.ts";

export interface Recent { id: string; app: string; name: string; at: number; handle?: any }

const open = () => new Promise<IDBDatabase>((ok, bad) => {
  const r = indexedDB.open("mavin-office", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("recent", { keyPath: "id" }); };
  r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error);
});
const done = (t: IDBTransaction) => new Promise<void>((ok, bad) => { t.oncomplete = () => ok(); t.onerror = () => bad(t.error); t.onabort = () => bad(t.error); });

export const appOf = (name: string) => (/\.docx?$|\.txt$|\.html?$/i.test(name) ? "docs" : /\.xlsx?$|\.csv$/i.test(name) ? "sheets" : /\.pptx?$/i.test(name) ? "slides" : /\.pdf$/i.test(name) ? "pdf" : "");

export async function addRecent(name: string, handle?: any) {
  const app = appOf(name); if (!app || !handle) return;
  try { const db = await open(), t = db.transaction("recent", "readwrite"); t.objectStore("recent").put({ id: `${app}:${name}`, app, name, at: Date.now(), handle }); await done(t); db.close(); } catch { /* the list is a convenience */ }
}
export async function listRecent(app: string): Promise<Recent[]> {
  try {
    const db = await open(), all: Recent[] = await new Promise((ok, bad) => { const r = db.transaction("recent").objectStore("recent").getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); }); db.close();
    return all.filter((x) => x.app === app).sort((a, b) => b.at - a.at).slice(0, 25);
  } catch { return []; }
}
export async function forgetRecent(id: string) { try { const db = await open(), t = db.transaction("recent", "readwrite"); t.objectStore("recent").delete(id); await done(t); db.close(); } catch { /* nothing to forget */ } }
/** The file behind a recent entry, or null when it was moved or permission was refused. */
export async function reopen(r: Recent): Promise<{ file: File; handle: any } | null> {
  try {
    const h = r.handle; if (!h) return null;
    // The Windows app keeps the file's place, and reads it again through its own bridge.
    if (h.desk) {
      const bridge = deskFiles();
      if (!bridge?.readFile) return null;
      const got = await bridge.readFile({ path: h.path });
      return { file: new File([got.bytes as BlobPart], got.name), handle: h };
    }
    if ((await h.queryPermission?.({ mode: "readwrite" })) !== "granted" && (await h.requestPermission?.({ mode: "readwrite" })) !== "granted") return null;
    return { file: await h.getFile(), handle: h };
  } catch { return null; }
}
