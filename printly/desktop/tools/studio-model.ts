/**
 * "Print a file": the pages being worked on, how a page is drawn on screen,
 * and how the finished PDF is built. No buttons here, only the work.
 */
import { prepare, prepareUrdu, stackFor, urduStack } from "./fonts.ts";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { degrees, PDFDocument } from "@cantoo/pdf-lib";
import { DEFAULT_LAYOUT, PHOTO_SIZES, paperMm, place } from "../../src/layout.ts";
import type { Layout } from "../../src/layout.ts";
import { draw, encode } from "./picture.ts";
import type { Filter } from "./picture.ts";
import type { Box } from "./pdf.ts";

export type PdfDoc = Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>;

export type Source = { kind: "pdf"; name: string; doc: PdfDoc; bytes: Uint8Array } | { kind: "image"; name: string; bitmap: ImageBitmap };

/** A piece of text that was changed or added. Places are shares of the page's width and height. */
export interface TextEdit {
  x: number;
  top: number;
  w: number;
  h: number;
  /** The line the letters stand on. */
  base: number;
  /** The letter size, as a share of the page's height. */
  size: number;
  text: string;
  /** What it said before; nothing for text that was added. */
  orig?: string;
  family: string;
  bold: boolean;
  italic: boolean;
  colour: string;
  /** The colour of the paper under the old words. */
  cover: string;
}

/** Things drawn on a page. Places are shares of the page's width and height, as the page is stored (before turning or cropping). */
export type Mark =
  | { k: "stroke"; pts: [number, number][]; colour: string; w: number }
  | { k: "erase"; pts: [number, number][]; w: number }
  | { k: "text"; text: string; x: number; y: number; size: number; colour: string; bold: boolean }
  | { k: "sign"; strokes: [number, number][][]; aspect: number; x: number; y: number; w: number; colour: string }
  | { k: "mark"; text: string; opacity: number; size: number; repeat: boolean };

export interface PageState {
  /** Which opened file the page comes from; -1 for a blank page. */
  src: number;
  index: number;
  /** The page's size in points (1/72 in) the way up it is shown, before any turning. */
  w: number;
  h: number;
  /** Quarter turns to the right. */
  turns: number;
  crop: Box | null;
  filter: Filter;
  brightness: number;
  contrast: number;
  /** How strongly the filter is applied, 0 to 1. */
  intensity: number;
  /** Drawing, signature, words and watermark put on the page. */
  marks: Mark[];
  /** Where the page sits on the paper, when a paper size is chosen. */
  layout: Layout;
  texts: TextEdit[];
}

export interface Project {
  sources: Source[];
  pages: PageState[];
  /** "same": every page keeps its own size. Otherwise a paper or photo size. */
  paper: string;
}

export const PAPERS: [string, string][] = [
  ["same", "As the file is"],
  ["A4", "A4"],
  ["A3", "A3"],
  ["A5", "A5"],
  ["Letter", "Letter"],
  ["Legal", "Legal"],
  ...PHOTO_SIZES.filter((s) => s.id !== "A4").map((s) => [s.id, `Photo ${s.label}`] as [string, string]),
];
export const isPhotoPaper = (paper: string) => PHOTO_SIZES.some((s) => s.id === paper && s.id !== "A4");

const A4 = [595.28, 841.89] as const;
const mmToPt = (mm: number) => (mm * 72) / 25.4;

// ── Opening files ──

export async function openPdf(bytes: Uint8Array): Promise<PdfDoc> {
  try {
    return await pdfjs.getDocument({ data: bytes.slice(), cMapUrl: "cmaps/", cMapPacked: true, standardFontDataUrl: "standard_fonts/", wasmUrl: "wasm/", fontExtraProperties: true }).promise;
  } catch (e) {
    if ((e as Error).name === "PasswordException") throw new Error("This PDF has a password. Use Unlock PDF first.");
    throw new Error("That file isn't a PDF this tool can read.");
  }
}

export const blankPage = (w: number, h: number): PageState => ({ src: -1, index: 0, w, h, turns: 0, crop: null, filter: "original", brightness: 0, contrast: 0, intensity: 1, marks: [], layout: { ...DEFAULT_LAYOUT }, texts: [] });

/** The pages a file adds. A picture becomes one page, about as big as it would print at 150 dots to the inch, but never bigger than A4. */
export async function pagesOf(source: Source, id: number): Promise<PageState[]> {
  const fresh = (index: number, w: number, h: number): PageState => ({ ...blankPage(w, h), src: id, index });
  if (source.kind === "image") {
    const { width, height } = source.bitmap;
    const fit = Math.min(72 / 150, Math.max(A4[0], A4[1]) / Math.max(width, height));
    return [fresh(0, width * fit, height * fit)];
  }
  // Sizes are read in groups, so a long file opens without waiting for each page in turn.
  const pages: PageState[] = [];
  const total = source.doc.numPages;
  for (let from = 1; from <= total; from += 24) {
    const group = await Promise.all(Array.from({ length: Math.min(24, total - from + 1) }, async (_, k) => {
      const page = await source.doc.getPage(from + k);
      const { width, height } = page.getViewport({ scale: 1 });
      page.cleanup?.();
      return fresh(from + k - 1, width, height);
    }));
    pages.push(...group);
  }
  return pages;
}

// ── Where things are ──

const quarter = (n: number) => ((Math.round(n) % 4) + 4) % 4;
export const turnedSize = (p: PageState): [number, number] => (p.turns % 2 ? [p.h, p.w] : [p.w, p.h]);

/** The part of the turned page that is kept, in points from its top left. */
export function windowOf(p: PageState) {
  const [tw, th] = turnedSize(p);
  const c = p.crop ?? { x: 0, y: 0, w: 1, h: 1 };
  return { x: c.x * tw, y: c.y * th, w: Math.max(1, c.w * tw), h: Math.max(1, c.h * th) };
}

/** Where the page sits on the sheet when a paper size is chosen: the sheet, and the page's place on it. */
export function sheetOf(paper: string, p: PageState) {
  if (paper === "same") return null;
  const [mw, mh] = paperMm({ paper, photoSize: paper });
  const win = windowOf(p);
  const [short, long] = [mmToPt(Math.min(mw, mh)), mmToPt(Math.max(mw, mh))];
  const wide = win.w > win.h;
  // A photo is set on the printer upright, so a wide picture is turned. Other paper turns to suit the page.
  const turn = isPhotoPaper(paper) && wide ? 1 : 0;
  const sheet: [number, number] = isPhotoPaper(paper) || !wide ? [short, long] : [long, short];
  const [rw, rh] = turn ? [win.h, win.w] : [win.w, win.h];
  return { width: sheet[0], height: sheet[1], turn, rect: place(sheet[0], sheet[1], rw, rh, p.layout) };
}

export const needsPicture = (p: PageState) => p.filter !== "original" || p.brightness !== 0 || p.contrast !== 0 || p.texts.length > 0 || p.marks.length > 0;

// ── Drawing a page ──

const baseCache = new Map<string, Promise<HTMLCanvasElement>>();

function renderBase(project: Project, p: PageState, width: number): Promise<HTMLCanvasElement> {
  return (async () => {
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round((width * p.h) / p.w));
    const source = project.sources[p.src];
    if (!source) {
      const g = canvas.getContext("2d")!;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, canvas.width, canvas.height);
    } else if (source.kind === "image") {
      const g = canvas.getContext("2d")!;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(source.bitmap, 0, 0, canvas.width, canvas.height);
    } else {
      const page = await source.doc.getPage(p.index + 1);
      const natural = page.getViewport({ scale: 1 });
      await page.render({ canvas, viewport: page.getViewport({ scale: canvas.width / natural.width }), background: "#fff" }).promise;
    }
    return canvas;
  })();
}

/** The page as it comes, at this width. Kept for a while, because the screen asks again and again. */
export function baseCanvas(project: Project, p: PageState, width: number) {
  const key = `${p.src}:${p.index}:${Math.round(width)}`;
  let found = baseCache.get(key);
  if (!found) {
    found = renderBase(project, p, width);
    baseCache.set(key, found);
    if (baseCache.size > 30) baseCache.delete(baseCache.keys().next().value!);
  }
  return found;
}

export const forgetPictures = () => baseCache.clear();

const RTL = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
export const isRtl = (text: string) => RTL.test(text);

export function paintTexts(canvas: HTMLCanvasElement, texts: TextEdit[]) {
  const g = canvas.getContext("2d")!;
  const W = canvas.width, H = canvas.height;
  for (const t of texts) {
    const px = t.size * H;
    const rtl = isRtl(t.text);
    g.font = `${t.italic ? "italic " : ""}${t.bold ? "bold " : ""}${px}px ${rtl ? urduStack(t.family) : t.family}`;
    g.direction = rtl ? "rtl" : "ltr";
    g.textAlign = rtl ? "right" : "left";
    g.textBaseline = "alphabetic";
    const width = g.measureText(t.text).width;
    const left = t.x * W, right = (t.x + t.w) * W;
    if (t.orig !== undefined) {
      g.fillStyle = t.cover;
      // The old words go; wider new words get their space covered too.
      const from = rtl ? Math.min(left, right - width) : left;
      const to = rtl ? right : Math.max(right, left + width);
      g.fillRect(from - 1.5, t.top * H - 1, to - from + 3, t.h * H + 2);
    }
    g.fillStyle = t.colour;
    g.fillText(t.text, rtl ? right : left, t.base * H);
  }
}

/** The colour of the paper beside a smudge: the average of the light pixels in a ring around the strokes. */
function paperAround(g: CanvasRenderingContext2D, W: number, H: number, pts: [number, number][], r: number): string {
  const xs = pts.map((p) => p[0] * W), ys = pts.map((p) => p[1] * H);
  const x0 = Math.max(0, Math.floor(Math.min(...xs) - r * 2.5)), y0 = Math.max(0, Math.floor(Math.min(...ys) - r * 2.5));
  const x1 = Math.min(W, Math.ceil(Math.max(...xs) + r * 2.5)), y1 = Math.min(H, Math.ceil(Math.max(...ys) + r * 2.5));
  const w = x1 - x0, h = y1 - y0;
  if (w < 1 || h < 1) return "#fff";
  const { data } = g.getImageData(x0, y0, w, h);
  const lights: number[][] = [];
  for (let i = 0; i < data.length; i += 4) lights.push([data[i], data[i + 1], data[i + 2]]);
  lights.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  const top = lights.slice(Math.floor(lights.length * 0.5));
  const sum = [0, 0, 0];
  for (const c of top) for (let k = 0; k < 3; k++) sum[k] += c[k];
  const n = top.length || 1;
  return `rgb(${Math.round(sum[0] / n)},${Math.round(sum[1] / n)},${Math.round(sum[2] / n)})`;
}

function line(g: CanvasRenderingContext2D, pts: [number, number][], W: number, H: number) {
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x * W, y * H) : g.moveTo(x * W, y * H)));
  if (pts.length === 1) g.lineTo(pts[0][0] * W + 0.01, pts[0][1] * H);
  g.stroke();
}

/** Paints the marks on a page picture. */
export function paintMarks(canvas: HTMLCanvasElement, marks: Mark[]) {
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  const W = canvas.width, H = canvas.height;
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const m of marks) {
    g.save();
    if (m.k === "erase" && m.pts.length) {
      g.strokeStyle = paperAround(g, W, H, m.pts, (m.w * W) / 2);
      g.lineWidth = m.w * W;
      line(g, m.pts, W, H);
    } else if (m.k === "stroke" && m.pts.length) {
      g.strokeStyle = m.colour;
      g.lineWidth = m.w * W;
      line(g, m.pts, W, H);
    } else if (m.k === "text") {
      const rtl = isRtl(m.text);
      g.fillStyle = m.colour;
      g.font = `${m.bold ? "bold " : ""}${m.size * H}px ${rtl ? urduStack("sans-serif") : "sans-serif"}`;
      g.direction = rtl ? "rtl" : "ltr";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(m.text, m.x * W, m.y * H);
    } else if (m.k === "sign") {
      const bw = m.w * W, bh = bw / m.aspect;
      g.strokeStyle = m.colour;
      g.lineWidth = Math.max(1.5, bw * 0.012);
      for (const s of m.strokes) line(g, s.map(([x, y]) => [m.x - m.w / 2 + x * m.w, (m.y * H - bh / 2 + y * bh) / H] as [number, number]), W, H);
    } else if (m.k === "mark") {
      g.globalAlpha = m.opacity;
      g.fillStyle = "#888";
      const rtl = isRtl(m.text);
      g.font = `bold ${m.size * W}px ${rtl ? urduStack("sans-serif") : "sans-serif"}`;
      g.direction = rtl ? "rtl" : "ltr";
      g.textAlign = "center";
      g.textBaseline = "middle";
      if (!m.repeat) {
        g.translate(W / 2, H / 2);
        g.rotate(-Math.PI / 6);
        g.fillText(m.text, 0, 0);
      } else {
        const step = Math.max(m.size * W * 3.5, 40);
        g.rotate(-Math.PI / 6);
        const reach = Math.hypot(W, H);
        for (let y = -reach; y < reach; y += step * 0.8) for (let x = -reach; x < reach; x += step * 1.4) g.fillText(m.text, x, y);
      }
    }
    g.restore();
  }
}

/** The page the way it will print: texts changed, turned, cropped and filtered. `width` is the dots across the whole page. */
export async function compose(project: Project, p: PageState, width: number, most: number, keep = true) {
  const base = keep ? await baseCanvas(project, p, width) : await renderBase(project, p, width);
  let source = base;
  if (p.texts.length) {
    if (p.texts.some((t) => isRtl(t.text))) await prepareUrdu();
    source = document.createElement("canvas");
    source.width = base.width;
    source.height = base.height;
    source.getContext("2d")!.drawImage(base, 0, 0);
    paintTexts(source, p.texts);
  }
  if (p.marks.length) {
    if (source === base) {
      source = document.createElement("canvas");
      source.width = base.width;
      source.height = base.height;
      source.getContext("2d")!.drawImage(base, 0, 0);
    }
    if (p.marks.some((m) => (m.k === "text" || m.k === "mark") && isRtl(m.text))) await prepareUrdu();
    paintMarks(source, p.marks);
  }
  return draw(source, { filter: p.filter, turns: p.turns, crop: p.crop, brightness: p.brightness, contrast: p.contrast, intensity: p.intensity }, most);
}

// ── Text on a page ──

export interface TextItem {
  x: number;
  top: number;
  w: number;
  h: number;
  base: number;
  size: number;
  text: string;
  family: string;
  bold: boolean;
  italic: boolean;
}

const URDU = `"Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", "Urdu Typesetting", "Segoe UI"`;
export function familyFor(name: string, generic: string) {
  return stackFor(name, plainFamily(name, generic));
}
function plainFamily(name: string, generic: string) {
  if (/times|serif|georgia|garamond|palatino|cambria|book|roman/i.test(name) && !/sans/i.test(name)) return `"Times New Roman", Georgia, ${URDU}, serif`;
  if (/courier|mono|consolas|lucida console/i.test(name)) return `"Courier New", ${URDU}, monospace`;
  if (/calibri|carlito/i.test(name)) return `Calibri, "Segoe UI", ${URDU}, sans-serif`;
  if (generic === "serif") return `"Times New Roman", ${URDU}, serif`;
  return `Arial, "Segoe UI", ${URDU}, sans-serif`;
}
export const defaultFamily = () => familyFor("", "sans-serif");

const itemCache = new Map<string, Promise<TextItem[]>>();

/** The lines of text a PDF page has, where they are and how they look. Pictures and scans have none. */
export function textItems(project: Project, p: PageState): Promise<TextItem[]> {
  const source = project.sources[p.src];
  if (source?.kind !== "pdf") return Promise.resolve([]);
  const key = `${p.src}:${p.index}`;
  let found = itemCache.get(key);
  if (!found) {
    found = (async () => {
      const page = await source.doc.getPage(p.index + 1);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      await prepare(await fontNames(page, content.items as { fontName: string }[]));
      type Raw = TextItem & { right: number; font: string };
      const raws: Raw[] = [];
      for (const item of content.items as { str: string; width: number; transform: number[]; fontName: string }[]) {
        if (!item.str || !item.str.trim()) continue;
        const t = pdfjs.Util.transform(viewport.transform, item.transform);
        const size = Math.hypot(t[2], t[3]);
        // Sideways and upside-down text isn't offered for changing.
        if (size < 2 || Math.abs(t[1]) > Math.abs(t[0]) * 0.15 || t[0] < 0) continue;
        let name = "", bold = false, italic = false;
        try {
          const font = (page as any).commonObjs.get(item.fontName);
          name = String(font?.name ?? "");
          bold = !!font?.bold || /bold|black|heavy|semibold/i.test(name);
          italic = !!font?.italic || /italic|oblique/i.test(name);
        } catch {
          /* the font isn't loaded; plain letters will do */
        }
        const generic = String((content.styles as any)[item.fontName]?.fontFamily ?? "").split(",").pop()!.trim();
        const left = t[4], base = t[5], width = item.width * viewport.scale;
        raws.push({ x: left / viewport.width, top: (base - size * 0.92) / viewport.height, w: width / viewport.width, h: (size * 1.2) / viewport.height, base: base / viewport.height, size: size / viewport.height, text: item.str, family: familyFor(name, generic), bold, italic, right: left + width, font: item.fontName });
      }
      // Words that stand side by side on one line are one piece of text.
      const lines: TextItem[] = [];
      let last: Raw | null = null;
      for (const r of raws) {
        const gap = last ? r.x * viewport.width - last.right : 0;
        if (last && r.font === last.font && Math.abs(r.base - last.base) * viewport.height < last.size * viewport.height * 0.15 && gap > -last.size * viewport.height * 0.3 && gap < last.size * viewport.height * 0.8) {
          const spaced = gap > last.size * viewport.height * 0.25 && !last.text.endsWith(" ") && !r.text.startsWith(" ");
          last.text += (spaced ? " " : "") + r.text;
          last.right = r.right;
          last.w = last.right / viewport.width - last.x;
        } else {
          lines.push((last = r));
        }
      }
      return lines;
    })();
    itemCache.set(key, found);
  }
  return found;
}

async function fontNames(page: any, items: { fontName: string }[]) {
  const names = new Set<string>();
  // The page's fonts are only known once its drawing steps have been read.
  await page.getOperatorList().catch(() => undefined);
  for (const key of new Set(items.map((i) => i.fontName))) {
    try {
      names.add(String(page.commonObjs.get(key)?.name ?? ""));
    } catch {
      /* not loaded */
    }
  }
  return names;
}

/** The colours of the paper and of the letters at a piece of text, read from the picture of the page. */
export function lookAt(page: HTMLCanvasElement, item: { x: number; top: number; w: number; h: number }) {
  const g = page.getContext("2d", { willReadFrequently: true })!;
  const W = page.width, H = page.height;
  const px = (x: number, y: number) => {
    const d = g.getImageData(Math.min(W - 1, Math.max(0, Math.round(x))), Math.min(H - 1, Math.max(0, Math.round(y))), 1, 1).data;
    return [d[0], d[1], d[2]];
  };
  const x0 = item.x * W, x1 = (item.x + item.w) * W, y0 = item.top * H, y1 = (item.top + item.h) * H;
  const ring = [px(x0 - 3, (y0 + y1) / 2), px(x1 + 3, (y0 + y1) / 2), px(x0 - 3, y0 - 2), px(x1 + 3, y1 + 2), px((x0 + x1) / 2, y0 - 3), px((x0 + x1) / 2, y1 + 3)];
  const middle = (i: number) => ring.map((c) => c[i]).sort((a, b) => a - b)[Math.floor(ring.length / 2)];
  const cover = [middle(0), middle(1), middle(2)];
  let far = 0, ink = [0, 0, 0];
  for (let y = y0; y <= y1; y += Math.max(1, (y1 - y0) / 12)) {
    for (let x = x0; x <= x1; x += Math.max(1, (x1 - x0) / 40)) {
      const c = px(x, y);
      const d = Math.abs(c[0] - cover[0]) + Math.abs(c[1] - cover[1]) + Math.abs(c[2] - cover[2]);
      if (d > far) (far = d), (ink = c);
    }
  }
  const css = (c: number[]) => `rgb(${c[0]},${c[1]},${c[2]})`;
  return { cover: css(cover), colour: far > 90 ? css(ink) : "#000" };
}

// ── Making the PDF ──

const turnShift = (t: number, w: number, h: number): [number, number] => (t === 0 ? [0, 0] : t === 1 ? [0, w] : t === 2 ? [w, h] : [h, 0]);

/** The finished PDF. Pages that were only moved, turned or cropped stay sharp; the rest are drawn as pictures. */
export async function buildPdf(project: Project, progress: (done: number, total: number) => void = () => {}): Promise<Uint8Array> {
  if (!project.pages.length) throw new Error("There are no pages.");
  const out = await PDFDocument.create();
  const libs = new Map<number, PDFDocument | null>();
  const library = async (id: number) => {
    if (!libs.has(id)) {
      const source = project.sources[id];
      try {
        libs.set(id, source?.kind === "pdf" ? await PDFDocument.load(source.bytes, { updateMetadata: false }) : null);
      } catch {
        libs.set(id, null);
      }
    }
    return libs.get(id) ?? null;
  };

  for (const [n, p] of project.pages.entries()) {
    progress(n, project.pages.length);
    const win = windowOf(p);
    const sheet = sheetOf(project.paper, p);
    const lib = p.src >= 0 ? await library(p.src) : null;
    const isPdf = project.sources[p.src]?.kind === "pdf";

    if (needsPicture(p) || (p.src >= 0 && (!isPdf || !lib))) {
      const dots = Math.min((p.w * 300) / 72, Math.sqrt((28e6 * p.w) / p.h));
      const canvas = await compose(project, p, dots, 6000, false);
      const jpg = await out.embedJpg(await encode(canvas, "jpg", 0.92));
      const page = out.addPage(sheet ? [sheet.width, sheet.height] : [win.w, win.h]);
      if (!sheet) page.drawImage(jpg, { x: 0, y: 0, width: win.w, height: win.h });
      else {
        const r = sheet.rect;
        const bottom = sheet.height - r.top - r.height;
        // A turned picture is drawn from its own corner, which after the turn is the bottom right of its place.
        if (!sheet.turn) page.drawImage(jpg, { x: r.left, y: bottom, width: r.width, height: r.height });
        else page.drawImage(jpg, { x: r.left, y: bottom + r.height, width: r.height, height: r.width, rotate: degrees(-90) });
      }
      continue;
    }
    if (!lib) {
      // A blank page with nothing written on it.
      out.addPage(sheet ? [sheet.width, sheet.height] : [win.w, win.h]);
      continue;
    }

    // A page of the PDF kept as it is.
    const [copy] = await out.copyPages(lib, [p.index]);
    const box = copy.getCropBox();
    const pw = box.width, ph = box.height;
    const T = quarter(copy.getRotation().angle / 90 + p.turns);
    // The kept part, from the way the page is shown back to the page as it is stored.
    const back = (a: number, b: number): [number, number] => (T === 0 ? [a, b] : T === 1 ? [b, ph - a] : T === 2 ? [pw - a, ph - b] : [pw - b, a]);
    const [u0, v0] = back(win.x, win.y);
    const [u1, v1] = back(win.x + win.w, win.y + win.h);
    const bw = Math.abs(u1 - u0), bh = Math.abs(v1 - v0);
    const left = box.x + Math.min(u0, u1), bottom = box.y + ph - Math.max(v0, v1);
    if (!sheet) {
      copy.setRotation(degrees(T * 90));
      copy.setMediaBox(left, bottom, bw, bh);
      copy.setCropBox(left, bottom, bw, bh);
      out.addPage(copy);
      continue;
    }
    // A page with nothing on it can't be placed (it is only drawn when the file is saved); it stays a blank sheet.
    if (!copy.node.Contents()) {
      out.addPage([sheet.width, sheet.height]);
      continue;
    }
    const ep = await out.embedPage(copy, { left, bottom, right: left + bw, top: bottom + bh });
    const turn = quarter(T + sheet.turn);
    const [sx, sy] = turnShift(turn, bw, bh);
    const r = sheet.rect;
    out.addPage([sheet.width, sheet.height]).drawPage(ep, { x: r.left + r.scale * sx, y: sheet.height - r.top - r.height + r.scale * sy, xScale: r.scale, yScale: r.scale, rotate: degrees(-90 * turn) });
  }
  progress(project.pages.length, project.pages.length);
  forgetPictures();
  return out.save();
}
