/**
 * The shared font library, on the page. A file's own font is looked up by name
 * (Calibri finds Carlito, which is drawn the same) and loaded only when a page
 * actually uses it. A font the library lacks is asked for online, once, so the
 * next shop gets it too. Urdu words use a proper Urdu font.
 */
import { baseName, squash } from "../../src/font-names.ts";
import type { LibraryFont } from "./ui.ts";

const RANGES: Record<string, string> = {
  latin: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
  arabic: "U+0600-06FF,U+0750-077F,U+0870-088E,U+0890-0891,U+0898-08E1,U+08E3-08FF,U+200C-200E,U+2010-2011,U+204F,U+2E41,U+FB50-FDFF,U+FE70-FE74,U+FE76-FEFC",
};

let library: LibraryFont[] = [];
let loading: Promise<void> | null = null;
const loaded = new Map<string, Promise<void>>();
const asked = new Set<string>();

export const URDU_FONTS = ["noto-nastaliq-urdu", "gulzar", "noto-naskh-arabic", "amiri", "lateef", "scheherazade-new"];
let urduId = "noto-nastaliq-urdu";

const cssName = (id: string) => `"PL ${id}"`;

async function bytesFor(id: string): Promise<Uint8Array> {
  if (window.tools?.fontFile) return window.tools.fontFile(id);
  const res = await fetch(`/api/fonts/files/${id}`);
  if (!res.ok) throw new Error("font file");
  return new Uint8Array(await res.arrayBuffer());
}

export function loadLibrary(): Promise<void> {
  loading ??= (async () => {
    try {
      const list = window.tools?.fontList ? await window.tools.fontList() : await (await fetch("/api/fonts")).json();
      library = Array.isArray(list?.fonts) ? list.fonts : [];
    } catch {
      library = [];
    }
  })();
  return loading;
}

export const libraryFonts = () => library;
export const urduFonts = () => library.filter((f) => URDU_FONTS.includes(f.id));

export function setUrdu(id: string) {
  urduId = id;
}

/** The library font that is, or stands in for, the font a file names. */
export function match(name: string): LibraryFont | undefined {
  const sq = squash(baseName(name));
  if (sq.length < 3) return undefined;
  return library.find((f) => squash(f.family) === sq || f.standsFor.some((s) => squash(s) === sq));
}

/** Makes a library font ready to draw with, fetching its files the first time. */
export function ensure(id: string): Promise<void> {
  let done = loaded.get(id);
  if (!done) {
    const font = library.find((f) => f.id === id);
    done = (async () => {
      if (!font) return;
      await Promise.all(
        font.files
          .filter((f) => RANGES[f.subset] && (f.weight === 400 || f.weight === 700))
          .map(async (f) => {
            try {
              const face = new FontFace(cssName(id).slice(1, -1), (await bytesFor(f.id)) as BufferSource, { weight: String(f.weight), style: f.style, unicodeRange: RANGES[f.subset] });
              document.fonts.add(await face.load());
            } catch {
              /* a file that won't load just means the fallback font is used */
            }
          }),
      );
    })();
    loaded.set(id, done);
  }
  return done;
}

/** For a PDF's font names: look up any the library lacks, then load the ones the page needs. */
export async function prepare(names: Iterable<string>): Promise<void> {
  await loadLibrary();
  const wanted = new Set<string>();
  for (const name of new Set(names)) {
    if (!name) continue;
    let found = match(name);
    const key = squash(baseName(name));
    if (!found && key.length >= 3 && !asked.has(key) && !/^(arial|times|courier|helvetica|symbol|zapf)/i.test(key)) {
      asked.add(key);
      try {
        const ask = window.tools?.fontFind ? await window.tools.fontFind(baseName(name)) : await onlineFind(baseName(name));
        if (ask.found) {
          loading = null;
          await loadLibrary();
          found = match(name);
        }
      } catch {
        /* offline: the stand-in font is used */
      }
    }
    if (found) wanted.add(found.id);
  }
  await Promise.all([...wanted].map(ensure));
}

async function onlineFind(name: string): Promise<{ found: boolean; id?: string }> {
  const res = await fetch("/api/fonts/find", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
  return res.ok ? res.json() : { found: false };
}

/** The CSS font stack for a file's font name, with the library font first when there is one. */
export function stackFor(name: string, fallback: string): string {
  const found = match(name);
  return found && loaded.has(found.id) ? `${cssName(found.id)}, ${fallback}` : fallback;
}

/** What Urdu and other right-to-left words are drawn with. */
export function urduStack(fallback: string): string {
  return library.some((f) => f.id === urduId) && loaded.has(urduId) ? `${cssName(urduId)}, ${fallback}` : fallback;
}

export const prepareUrdu = () => ensure(urduId);
