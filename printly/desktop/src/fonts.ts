/**
 * The shared font library for the Tools window: the list and the files come from
 * the PrintLey server and are kept on this computer, so a file keeps its look
 * even when the shop is offline.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

let folder = "";
let serverOf: () => string | undefined = () => undefined;
let finder: (name: string) => Promise<{ found: boolean; id?: string }> = async () => ({ found: false });

export function configureFonts(dataDir: string, server: () => string | undefined, find: typeof finder) {
  folder = join(dataDir, "fonts");
  serverOf = server;
  finder = find;
  mkdirSync(folder, { recursive: true });
}

async function fromServer(path: string) {
  const server = serverOf();
  if (!server) throw new Error("Not connected");
  const res = await fetch(`${server}/api/fonts${path}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Server answered ${res.status}`);
  return res;
}

export async function fontList() {
  const kept = join(folder, "library.json");
  try {
    const list = await (await fromServer("")).json();
    writeFileSync(kept, JSON.stringify(list));
    return list;
  } catch {
    return existsSync(kept) ? JSON.parse(readFileSync(kept, "utf8")) : { fonts: [] };
  }
}

export async function fontFile(id: unknown) {
  const key = String(id);
  if (!/^\d{1,12}$/.test(key)) throw new Error("Not a font file");
  const file = join(folder, `${key}.woff2`);
  if (existsSync(file)) return new Uint8Array(readFileSync(file));
  const bytes = new Uint8Array(await (await fromServer(`/files/${key}`)).arrayBuffer());
  writeFileSync(file, bytes);
  return bytes;
}

export const fontFind = async (name: unknown) => finder(String(name ?? "").slice(0, 120));

export const actions: Record<string, (value: any) => unknown> = { fontList, fontFile, fontFind };
