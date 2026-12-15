/**
 * Mavin PDF: reading scanned pages (OCR). The engine, its worker and the English and Urdu language
 * files are all served from this site (/ocr), so no page picture leaves the computer.
 */
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import type { Line } from "./pdf-convert.ts";
import { toUser } from "./pdf-model.ts";
import type { Geo } from "./pdf-model.ts";

export type OcrLang = "eng" | "urd" | "eng+urd";
export const OCR_LANGS: [OcrLang, string][] = [["eng", "English"], ["urd", "Urdu"], ["eng+urd", "English and Urdu"]];

export interface Word { text: string; x0: number; y0: number; x1: number; y1: number }
export interface Recognised { lines: Line[]; words: Word[]; confidence: number }

let worker: { lang: string; w: Promise<any> } | null = null;

const start = async (lang: OcrLang, status: (s: string) => void) => {
  if (worker && worker.lang === lang) return worker.w;
  if (worker) { const old = worker.w; worker = null; void old.then((w) => w.terminate()).catch(() => undefined); }
  const w = (async () => {
    const { createWorker } = await import("tesseract.js");
    return createWorker(lang.split("+"), 1, {
      workerPath: "/ocr/worker.min.js", corePath: "/ocr", langPath: "/ocr", gzip: false, workerBlobURL: false,
      logger: (m: any) => { if (m.status === "recognizing text") status(`Reading… ${Math.round((m.progress ?? 0) * 100)}%`); else if (/load|initializ/.test(String(m.status))) status("Starting the reader…"); },
    } as any);
  })();
  worker = { lang, w };
  try { return await w; } catch (e) { worker = null; throw e; }
};

export async function stopOcr() { if (worker) { const w = worker.w; worker = null; try { (await w).terminate(); } catch { /* already gone */ } } }

/** Reads one page picture. Sizes come back in points (the picture's pixels divided by its scale). */
export async function recognise(canvas: HTMLCanvasElement, scale: number, lang: OcrLang, status: (s: string) => void): Promise<Recognised> {
  const w = await start(lang, status);
  const { data } = await w.recognize(canvas, {}, { blocks: true, text: true });
  const lines: Line[] = [], words: Word[] = [];
  const blocks: any[] = data.blocks ?? [];
  const rawLines: any[] = blocks.length ? blocks.flatMap((b) => (b.paragraphs ?? []).flatMap((p: any) => p.lines ?? [])) : data.lines ?? [];
  for (const l of rawLines) {
    const ws: any[] = (l.words ?? []).filter((x: any) => x.text?.trim());
    if (!ws.length || !String(l.text).trim()) continue;
    const parts = ws.map((x) => ({ s: String(x.text).trim(), x: x.bbox.x0 / scale, w: (x.bbox.x1 - x.bbox.x0) / scale }));
    const h = (l.bbox.y1 - l.bbox.y0) / scale;
    lines.push({ text: String(l.text).replace(/\s+/g, " ").trim(), x: l.bbox.x0 / scale, y: l.bbox.y1 / scale - h * 0.2, w: (l.bbox.x1 - l.bbox.x0) / scale, h, parts });
    for (const x of ws) words.push({ text: String(x.text).trim(), x0: x.bbox.x0 / scale, y0: x.bbox.y0 / scale, x1: x.bbox.x1 / scale, y1: x.bbox.y1 / scale });
  }
  return { lines, words, confidence: Math.round(data.confidence ?? 0) };
}

/**
 * Lays the recognised words, unseen, over each page so the PDF can be searched and copied from.
 * Only Latin letters can be written this way; Urdu words are left out (they stay in the text you can copy).
 */
export async function addTextLayer(bytes: Uint8Array, pages: Map<number, Word[]>, geos: Geo[]) {
  const d = await PDFDocument.load(bytes, { ignoreEncryption: false } as any), font = await d.embedFont(StandardFonts.Helvetica), list = d.getPages();
  let written = 0, skipped = 0;
  for (const [n, words] of pages) {
    const page = list[n], g = geos[n]; if (!page || !g) continue;
    for (const w of words) {
      let t = w.text; try { font.encodeText(t); } catch { t = t.replace(/[^\x20-\x7E -ÿ]/g, ""); }
      if (!t.trim() || t.length < w.text.length * 0.6) { skipped++; continue; }
      const width = Math.max(1, w.x1 - w.x0), hgt = Math.max(2, w.y1 - w.y0);
      const at1 = font.widthOfTextAtSize(t, 1) || 1, size = Math.max(2, Math.min(hgt * 1.2, width / at1));
      const [ux, uy] = toUser(g, w.x0, w.y1 - hgt * 0.2);
      page.drawText(t, { x: ux, y: uy, size, font, opacity: 0 });
      written++;
    }
  }
  return { data: await d.save(), written, skipped };
}
