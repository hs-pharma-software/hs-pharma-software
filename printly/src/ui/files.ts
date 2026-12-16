/**
 * Opening and saving files on the person's own computer. Chrome, Edge and the PrintLey Shop app
 * let a page choose a file and write back to it (so Ctrl+S saves in place); other browsers
 * fall back to a normal download.
 */
export interface FileType { description: string; accept: Record<string, string[]> }
export interface Picked { file: File; handle?: any }

import { addRecent } from "./recent.ts";

const w = () => window as any;

/** The Windows app has no browser file pickers (they never show a window there), so it opens and saves through its own bridge. */
interface DeskFiles {
  openFile: (job: { extensions: string[] }) => Promise<{ name: string; path: string; bytes: Uint8Array } | null>;
  saveFile: (job: { name: string; extensions: string[]; bytes: Uint8Array }) => Promise<{ name: string; path: string } | null>;
  writeFile: (job: { path: string; bytes: Uint8Array }) => Promise<void>;
  /** A file picked in an earlier visit, for the Recent list. */
  readFile?: (job: { path: string }) => Promise<{ name: string; path: string; bytes: Uint8Array }>;
}
export function deskFiles(): DeskFiles | null {
  for (const win of [window, window.parent]) {
    try {
      const b = (win as unknown as { printleyShop?: Partial<DeskFiles> }).printleyShop;
      if (b?.openFile && b.saveFile && b.writeFile) return b as DeskFiles;
    } catch { /* another site's frame */ }
  }
  return null;
}
const extensionsOf = (types: FileType[]) => [...new Set(types.flatMap((t) => Object.values(t.accept).flat()).map((e) => e.replace(/^\./, "").toLowerCase()))];
/** What a page keeps to save into the same file again: only the app can say which file it is. */
const deskHandle = (path: string, name: string) => ({ desk: true, path, name });

export async function pickFile(types: FileType[], fallbackAccept: string): Promise<Picked | null> {
  const desk = deskFiles();
  if (desk) {
    const got = await desk.openFile({ extensions: extensionsOf(types) }).catch(() => null);
    if (!got) return null;
    const handle = deskHandle(got.path, got.name);
    void addRecent(got.name, handle);
    return { file: new File([got.bytes as BlobPart], got.name), handle };
  }
  if (w().showOpenFilePicker) {
    try {
      const [handle] = await w().showOpenFilePicker({ types, multiple: false });
      const file = await handle.getFile(); void addRecent(file.name, handle);
      return { file, handle };
    } catch {
      return null; // cancelled
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = fallbackAccept;
    input.onchange = () => resolve(input.files?.[0] ? { file: input.files[0] } : null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Saves into the file the person chose before when there is one, else asks where. Returns the handle to keep, or null when cancelled. */
export async function saveFile(blob: Blob, name: string, types: FileType[], handle?: any, forceAsk = false): Promise<{ handle?: any; name: string } | null> {
  const desk = deskFiles();
  if (desk) {
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (!forceAsk && handle?.desk) { await desk.writeFile({ path: handle.path, bytes }); void addRecent(handle.name, handle); return { handle, name: handle.name }; }
      const got = await desk.saveFile({ name, extensions: extensionsOf(types), bytes });
      if (!got) return null;
      const saved = deskHandle(got.path, got.name);
      void addRecent(got.name, saved);
      return { handle: saved, name: got.name };
    } catch (e) {
      alert(String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
      return null;
    }
  }
  if (w().showSaveFilePicker) {
    try {
      const target = !forceAsk && handle ? handle : await w().showSaveFilePicker({ suggestedName: name, types });
      const stream = await target.createWritable();
      await stream.write(blob);
      await stream.close(); void addRecent(target.name ?? name, target);
      return { handle: target, name: target.name ?? name };
    } catch (e: any) {
      if (e?.name === "AbortError") return null;
      // Some folders can't be written to; fall through to a download.
    }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
  return { name };
}

/** A file the shop opened from the WhatsApp panel of the Windows app. The page address says which one; the portal around this editor hands the bytes over, and only to its own frame. */
export async function whatsappFile(): Promise<Picked | null> {
  const id = new URLSearchParams(location.search).get("wa");
  if (!id || !/^[0-9a-f-]{36}$/i.test(id) || window.parent === window) return null;
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => { clearTimeout(timer); window.removeEventListener("message", onMessage); fn(); };
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { printley?: string; id?: string; name?: string; type?: string; bytes?: Uint8Array } | null;
      if (e.source !== window.parent || e.origin !== location.origin || d?.printley !== "wa-file" || d.id !== id || !d.bytes) return;
      done(() => resolve({ file: new File([d.bytes as BlobPart], d.name || "WhatsApp file", { type: d.type || "" }) }));
    };
    const timer = setTimeout(() => done(() => reject(new Error("The file couldn't be opened. Close this and open it again from the WhatsApp list."))), 8000);
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ printley: "wa-get", id }, location.origin);
  });
}
