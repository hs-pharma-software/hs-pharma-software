/** The font library: free-licence fonts fetched once from Fontsource and kept in our own database. */
import { baseName, squash } from "../font-names.ts";
import { MORE_FONTS } from "./font-list.ts";
import type { Db } from "./db.ts";
import { bad, missing, rateLimit } from "./util.ts";

const CATALOGUE = "https://api.fontsource.org/v1/fonts";
const FILE_HOST = "https://cdn.jsdelivr.net/fontsource/fonts/";
const LICENCES = ["OFL-1.1", "Apache-2.0", "Ubuntu"];
const MAX_FILE = 4 * 1024 * 1024;

/** Fonts every shop gets, and the Microsoft fonts the first ones can stand in for with the same letter widths. */
export const STARTER: { id: string; standsFor?: string[] }[] = [
  { id: "carlito", standsFor: ["Calibri"] },
  { id: "caladea", standsFor: ["Cambria"] },
  { id: "arimo", standsFor: ["Arial", "Helvetica", "Liberation Sans"] },
  { id: "tinos", standsFor: ["Times New Roman", "Times", "Liberation Serif"] },
  { id: "cousine", standsFor: ["Courier New", "Courier", "Liberation Mono"] },
  { id: "open-sans", standsFor: ["Segoe UI", "Verdana", "Tahoma"] },
  { id: "roboto" }, { id: "lato" }, { id: "inter" }, { id: "noto-sans" }, { id: "noto-serif" },
  { id: "merriweather" }, { id: "playfair-display" }, { id: "source-sans-3", standsFor: ["Source Sans Pro"] },
  { id: "montserrat" }, { id: "poppins" }, { id: "lora" }, { id: "pt-sans" }, { id: "nunito" },
  { id: "raleway" }, { id: "oswald" }, { id: "ubuntu" },
  // For Urdu and other Arabic-script typing
  { id: "noto-nastaliq-urdu", standsFor: ["Jameel Noori Nastaleeq", "Nafees Nastaleeq", "Urdu Typesetting"] },
  { id: "gulzar" }, { id: "noto-naskh-arabic", standsFor: ["Arabic Typesetting", "Traditional Arabic"] },
  { id: "amiri" }, { id: "lateef" }, { id: "scheherazade-new" }, { id: "mirza" }, { id: "noto-kufi-arabic" }, { id: "cairo" },
];

interface Entry {
  id: string;
  family: string;
  subsets: string[];
  weights: number[];
  styles: string[];
  category: string;
  license: string;
}

let catalogue: { at: number; list: Entry[] } | null = null;

async function getCatalogue(fetcher: typeof fetch): Promise<Entry[]> {
  if (catalogue && Date.now() - catalogue.at < 3_600_000) return catalogue.list;
  const res = await fetcher(CATALOGUE, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw bad("The font catalogue couldn't be reached. Try again later.");
  catalogue = { at: Date.now(), list: (await res.json()) as Entry[] };
  return catalogue.list;
}

/** Fetches a font's files and keeps them. Does nothing for a font already here. */
export async function installFont(db: Db, id: string, fetcher: typeof fetch = fetch, standsFor: string[] = []) {
  if (!/^[a-z0-9-]{2,60}$/.test(id)) throw bad("That isn't a font name.");
  if ((await db.query("SELECT 1 FROM fonts WHERE id=$1", [id])).length) return;
  const res = await fetcher(`${CATALOGUE}/${id}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw missing("That font");
  const info = (await res.json()) as Entry & { variants: Record<string, Record<string, Record<string, { url: { woff2?: string } }>>> };
  if (!LICENCES.includes(info.license)) throw bad(`${info.family} has a licence (${info.license}) that doesn't let us keep a copy.`);
  const scripts = ["latin", "arabic"].filter((s) => info.subsets.includes(s));
  if (!scripts.length) throw bad(`${info.family} has no Latin or Arabic letters.`);
  const wanted = [400, 700].filter((w) => info.weights.includes(w));
  const weights = wanted.length ? wanted : [info.weights[0]];
  const files: { weight: number; style: string; subset: string; bytes: Uint8Array }[] = [];
  for (const weight of weights) {
    for (const style of info.styles) {
      for (const subset of scripts) {
        const url = info.variants?.[String(weight)]?.[style]?.[subset]?.url?.woff2;
        if (!url) continue;
        if (!url.startsWith(FILE_HOST)) throw bad("That font comes from somewhere we don't download from.");
        const file = await fetcher(url, { signal: AbortSignal.timeout(60_000) });
        if (!file.ok) continue;
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (bytes.length > MAX_FILE || bytes.length < 200) continue;
        files.push({ weight, style, subset, bytes });
      }
    }
  }
  if (!files.length) throw bad(`${info.family} couldn't be downloaded.`);
  await db.tx(async (q) => {
    await q.query("INSERT INTO fonts (id, family, category, scripts, licence, stands_for) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING", [id, info.family, info.category ?? "", scripts, info.license, standsFor]);
    for (const f of files) await q.query("INSERT INTO font_files (font_id, weight, style, subset, bytes) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING", [id, f.weight, f.style, f.subset, f.bytes]);
  });
}

export async function removeFont(db: Db, id: string) {
  await db.query("DELETE FROM fonts WHERE id=$1", [id]);
}

/** What the apps need to use the library: every font and where its files are. */
export async function listFonts(db: Db) {
  const fonts = await db.query<{ id: string; family: string; category: string; scripts: string[]; stands_for: string[] }>("SELECT id, family, category, scripts, stands_for FROM fonts ORDER BY family");
  const files = await db.query<{ id: string; font_id: string; weight: number; style: string; subset: string }>("SELECT id::text, font_id, weight, style, subset FROM font_files ORDER BY font_id, weight, style, subset");
  return {
    fonts: fonts.map((f) => ({
      id: f.id,
      family: f.family,
      category: f.category,
      scripts: f.scripts,
      standsFor: f.stands_for,
      files: files.filter((x) => x.font_id === f.id).map((x) => ({ id: x.id, weight: x.weight, style: x.style, subset: x.subset })),
    })),
  };
}

export async function fontFile(db: Db, id: string) {
  if (!/^\d{1,12}$/.test(id)) throw missing("That font file");
  const [row] = await db.query<{ bytes: Uint8Array }>("SELECT bytes FROM font_files WHERE id=$1", [id]);
  if (!row) throw missing("That font file");
  return new Response(new Uint8Array(row.bytes), { headers: { "Content-Type": "font/woff2", "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*" } });
}

/** Super Admin's search of the whole catalogue, with what is already kept. */
export async function searchCatalogue(db: Db, query: string, fetcher: typeof fetch = fetch) {
  const q = squash(query);
  const kept = new Set((await db.query<{ id: string }>("SELECT id FROM fonts")).map((f) => f.id));
  const list = await getCatalogue(fetcher);
  const found = q.length < 2 ? [] : list.filter((f) => squash(f.family).includes(q) && LICENCES.includes(f.license)).slice(0, 30);
  return { found: found.map((f) => ({ id: f.id, family: f.family, category: f.category, subsets: f.subsets, installed: kept.has(f.id) })) };
}

/**
 * A font a file uses that the library doesn't have yet: look it up by name, and if it is
 * free to keep, download it for everyone from now on. Answers whether the library now has it.
 */
export async function findFont(db: Db, name: string, key: string, fetcher: typeof fetch = fetch) {
  const family = baseName(name);
  const want = squash(family);
  if (want.length < 3 || want.length > 60) return { found: false };
  const have = (await db.query<{ id: string; family: string; stands_for: string[] }>("SELECT id, family, stands_for FROM fonts")).find((f) => squash(f.family) === want || f.stands_for.some((s) => squash(s) === want));
  if (have) return { found: true, id: have.id };
  await rateLimit(db, `fontfind:${key}`, 30, 3600);
  const hit = (await getCatalogue(fetcher)).find((f) => squash(f.family) === want && LICENCES.includes(f.license));
  if (!hit) return { found: false };
  try {
    await installFont(db, hit.id, fetcher);
  } catch {
    return { found: false };
  }
  return { found: true, id: hit.id };
}

let seeding = false;
/** Keeps the starter set in place. Runs in the background when the server starts; a font that fails is tried again next time. */
export async function ensureStarterFonts(db: Db, log: (line: string) => void = console.log, fetcher: typeof fetch = fetch) {
  if (seeding) return;
  seeding = true;
  try {
    const have = new Set((await db.query<{ id: string }>("SELECT id FROM fonts")).map((f) => f.id));
    for (const font of STARTER) {
      if (have.has(font.id)) continue;
      try {
        await installFont(db, font.id, fetcher, font.standsFor ?? []);
        log(`[fonts] added ${font.id}`);
      } catch (e) {
        log(`[fonts] ${font.id}: ${e instanceof Error ? e.message : e}`);
      }
    }
  } finally {
    seeding = false;
  }
}

let growing = false;
/**
 * Adds the wider set: a long list of liked free fonts, and every free font in the catalogue that has Arabic
 * letters (so Urdu, Arabic and Persian typing has real choice). One at a time, in the background; a font that
 * fails is tried again next start, and ones already kept are skipped without a download.
 */
export async function ensureMoreFonts(db: Db, log: (line: string) => void = console.log, fetcher: typeof fetch = fetch, extra: string[] = MORE_FONTS) {
  if (growing) return;
  growing = true;
  try {
    const have = new Set((await db.query<{ id: string }>("SELECT id FROM fonts")).map((f) => f.id));
    let ids = [...extra];
    try {
      ids = [...ids, ...(await getCatalogue(fetcher)).filter((f) => LICENCES.includes(f.license) && f.subsets.includes("arabic")).map((f) => f.id)];
    } catch (e) {
      log(`[fonts] Arabic-script list: ${e instanceof Error ? e.message : e}`);
    }
    let added = 0;
    for (const id of [...new Set(ids)]) {
      if (have.has(id)) continue;
      try {
        await installFont(db, id, fetcher);
        added++;
      } catch (e) {
        log(`[fonts] ${id}: ${e instanceof Error ? e.message : e}`);
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    log(`[fonts] wider set done, ${added} added`);
  } finally {
    growing = false;
  }
}
