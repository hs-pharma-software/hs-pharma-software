/**
 * Opening and saving files on the person's own computer. Chrome, Edge and the PrintLey Shop app
 * let a page choose a file and write back to it (so Ctrl+S saves in place); other browsers
 * fall back to a normal download.
 */
export interface FileType { description: string; accept: Record<string, string[]> }
export interface Picked { file: File; handle?: any }

import { addRecent } from "./recent.ts";

const w = () => window as any;

export async function pickFile(types: FileType[], fallbackAccept: string): Promise<Picked | null> {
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

/** A file a shop member opened from the WhatsApp inbox: the page address says which message, and the server hands it over after checking who is asking. */
export async function whatsappFile(): Promise<Picked | null> {
  const id = new URLSearchParams(location.search).get("wa");
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const res = await fetch(`/api/shop/whatsapp/files/${id}`, { cache: "no-store" });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "The file couldn't be opened.");
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "WhatsApp file";
  return { file: new File([await res.blob()], name, { type: res.headers.get("content-type") ?? "" }) };
}
