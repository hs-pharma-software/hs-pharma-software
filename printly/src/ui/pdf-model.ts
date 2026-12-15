/** Mavin PDF: the comment model, page geometry, and writing everything back into the PDF. */
import { BlendMode, degrees, LineCapStyle, PDFArray, PDFRawStream, PDFCheckBox, PDFDocument, PDFDropdown, PDFName, PDFOptionList, PDFRadioGroup, PDFString, PDFTextField, rgb } from "@cantoo/pdf-lib";

export type Kind = "highlight" | "underline" | "strike" | "ink" | "rect" | "ellipse" | "line" | "arrow" | "text" | "note" | "stamp" | "image" | "link" | "redact";
export interface Rect { x: number; y: number; w: number; h: number }
/** A mark on a page. Everything is in points on the page as shown (top-left origin, zoom 1). */
export interface Ann {
  id: string; page: number; kind: Kind;
  x: number; y: number; w: number; h: number;
  color: string; width: number; fill?: string | null; opacity?: number;
  pts?: [number, number][]; rects?: Rect[];
  text?: string; size?: number; font?: string; bold?: boolean; italic?: boolean;
  src?: string;
}

/** Where a page sits: its visible box, rotation, and size as shown at zoom 1. */
export interface Geo { x0: number; y0: number; x1: number; y1: number; rotate: number; vw: number; vh: number }

/** Things that belong to the whole document: watermark, page colour, header and footer. */
export interface Deco {
  watermark?: { text: string; size: number; color: string; opacity: number; angle: number };
  background?: string;
  header?: [string, string, string]; footer?: [string, string, string]; hfSize?: number;
  /** Password and what a reader may do; written when the file is saved. */
  protect?: { user: string; owner: string; print: boolean; copy: boolean; modify: boolean };
  meta?: { title: string; author: string; subject: string; keywords: string };
  sanitize?: boolean; flatten?: boolean;
}
/** The password the open file asked for, so every step can read it. */
let pdfPassword: string | undefined;
export const setPdfPassword = (p?: string) => { pdfPassword = p; };
export const decoText = (t: string, page: number, pages: number) => t.replace(/\{page\}/gi, String(page)).replace(/\{pages\}/gi, String(pages)).replace(/\{date\}/gi, new Date().toLocaleDateString("en-GB"));

export const uid = () => Math.random().toString(36).slice(2, 10);

const dims = (g: Geo) => ({ W: g.x1 - g.x0, H: g.y1 - g.y0 });
/** A point on the shown page to a point in the PDF's own space. */
export function toUser(g: Geo, vx: number, vy: number): [number, number] {
  const { W, H } = dims(g);
  const [ux, uy] = g.rotate === 90 ? [vy, vx] : g.rotate === 180 ? [W - vx, vy] : g.rotate === 270 ? [W - vy, H - vx] : [vx, H - vy];
  return [ux + g.x0, uy + g.y0];
}
/** The other way round: a point in the PDF's own space to the shown page. */
export function toView(g: Geo, ux: number, uy: number): [number, number] {
  const { W, H } = dims(g);
  const x = ux - g.x0, y = uy - g.y0;
  return g.rotate === 90 ? [y, x] : g.rotate === 180 ? [W - x, y] : g.rotate === 270 ? [H - y, W - x] : [x, H - y];
}
const boxOf = (g: Geo, r: Rect) => {
  const [ax, ay] = toUser(g, r.x, r.y), [bx, by] = toUser(g, r.x + r.w, r.y + r.h);
  return { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
};

export function hex(c: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(c);
  const n = m ? parseInt(m[1], 16) : 0;
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

export function moveAnn(a: Ann, dx: number, dy: number): Ann {
  return { ...a, x: a.x + dx, y: a.y + dy, pts: a.pts?.map(([x, y]) => [x + dx, y + dy] as [number, number]), rects: a.rects?.map((r) => ({ ...r, x: r.x + dx, y: r.y + dy })) };
}
export function bbox(a: Ann): Rect {
  if (a.rects?.length) {
    const x = Math.min(...a.rects.map((r) => r.x)), y = Math.min(...a.rects.map((r) => r.y));
    return { x, y, w: Math.max(...a.rects.map((r) => r.x + r.w)) - x, h: Math.max(...a.rects.map((r) => r.y + r.h)) - y };
  }
  if (a.pts?.length) {
    const xs = a.pts.map((p) => p[0]), ys = a.pts.map((p) => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  return { x: a.x, y: a.y, w: a.w, h: a.h };
}

// ── Text as a picture, so any font and any language (Urdu included) lands in the PDF exactly as shown ──
export interface TextArt { text: string; family: string; size: number; color: string; bold?: boolean; italic?: boolean; w?: number; h?: number; center?: boolean; bg?: string; border?: string; pad?: number }
export async function textPng(o: TextArt): Promise<{ data: Uint8Array; w: number; h: number }> {
  const S = 4, pad = o.pad ?? 0;
  const font = `${o.italic ? "italic " : ""}${o.bold ? "bold " : ""}${o.size * S}px ${o.family}`;
  try { await document.fonts.load(font, o.text || "a"); } catch { /* keep going with what is loaded */ }
  const canvas = document.createElement("canvas");
  let ctx = canvas.getContext("2d")!;
  ctx.font = font;
  const maxW = o.w ? (o.w - 2 * pad) * S : Infinity;
  const lines: string[] = [];
  for (const para of o.text.split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxW) { lines.push(line); line = word; } else line = next;
    }
    lines.push(line);
  }
  const lh = o.size * 1.25 * S;
  const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const W = Math.max(2, Math.ceil(o.w ? o.w * S : widest + 2 * pad * S));
  const H = Math.max(2, Math.ceil(o.h ? o.h * S : lines.length * lh + 2 * pad * S));
  canvas.width = W; canvas.height = H;
  ctx = canvas.getContext("2d")!;
  ctx.font = font;
  if (o.bg) { ctx.fillStyle = o.bg; ctx.fillRect(0, 0, W, H); }
  if (o.border) { ctx.strokeStyle = o.border; ctx.lineWidth = 2 * S; ctx.strokeRect(S, S, W - 2 * S, H - 2 * S); }
  ctx.fillStyle = o.color; ctx.textBaseline = "middle";
  const rtl = /[֐-ࣿ]/.test(o.text);
  ctx.direction = rtl ? "rtl" : "ltr";
  ctx.textAlign = o.center ? "center" : rtl ? "right" : "left";
  const top = o.center && o.h ? (H - lines.length * lh) / 2 : pad * S;
  lines.forEach((l, i) => ctx.fillText(l, o.center ? W / 2 : rtl ? W - pad * S : pad * S, top + (i + 0.5) * lh));
  const blob: Blob = await new Promise((done) => canvas.toBlob((b) => done(b!), "image/png"));
  return { data: new Uint8Array(await blob.arrayBuffer()), w: W / S, h: H / S };
}

// ── Form fields ──
export interface FormWidget { page: number; x: number; y: number; w: number; h: number; on?: string }
export interface FormField { name: string; kind: "text" | "check" | "radio" | "select" | "list"; options: string[]; multiline: boolean; max?: number; value: string | boolean; widgets: FormWidget[] }

/** Reads the fill-in fields of a PDF with where each one sits on the shown pages. */
export async function readForm(bytes: Uint8Array, geos: Geo[]): Promise<FormField[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, password: pdfPassword });
  const pages = doc.getPages();
  const out: FormField[] = [];
  for (const field of doc.getForm().getFields()) {
    let kind: FormField["kind"]; let value: string | boolean = ""; let options: string[] = []; let multiline = false; let max: number | undefined;
    if (field instanceof PDFTextField) { kind = "text"; value = field.getText() ?? ""; multiline = field.isMultiline(); max = field.getMaxLength(); }
    else if (field instanceof PDFCheckBox) { kind = "check"; value = field.isChecked(); }
    else if (field instanceof PDFRadioGroup) { kind = "radio"; options = field.getOptions(); value = field.getSelected() ?? ""; }
    else if (field instanceof PDFDropdown) { kind = "select"; options = field.getOptions(); value = field.getSelected()[0] ?? ""; }
    else if (field instanceof PDFOptionList) { kind = "list"; options = field.getOptions(); value = field.getSelected()[0] ?? ""; }
    else continue;
    const widgets: FormWidget[] = [];
    for (const w of field.acroField.getWidgets()) {
      let page = pages.findIndex((p) => p.ref === w.P());
      if (page < 0) page = pages.findIndex((p) => p.node.Annots()?.asArray().some((r: any) => doc.context.lookup(r) === w.dict));
      if (page < 0 || !geos[page]) continue;
      const r = w.getRectangle(), g = geos[page];
      const [ax, ay] = toView(g, r.x, r.y), [bx, by] = toView(g, r.x + r.width, r.y + r.height);
      widgets.push({ page, x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay), on: kind === "radio" ? (w.getOnValue()?.decodeText() ?? undefined) : undefined });
    }
    if (widgets.length) out.push({ name: field.getName(), kind, options, multiline, max, value, widgets });
  }
  return out;
}

/** Writes the marks and the filled form into a copy of the PDF. The marks become part of the page (flattened). */
export async function writePdf(bytes: Uint8Array, anns: Ann[], geos: Geo[], form: FormField[], values: Record<string, string | boolean>, deco: Deco = {}, final = false): Promise<{ data: Uint8Array; skipped: string[] }> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, password: pdfPassword });
  const skipped: string[] = [];
  if (form.length) {
    const f = doc.getForm();
    for (const field of form) {
      const v = values[field.name];
      if (v === undefined || v === field.value) continue;
      try {
        const x = f.getField(field.name);
        if (x instanceof PDFTextField) x.setText(String(v));
        else if (x instanceof PDFCheckBox) (v ? x.check() : x.uncheck());
        else if (x instanceof PDFRadioGroup) { if (v) x.select(String(v)); }
        else if (x instanceof PDFDropdown || x instanceof PDFOptionList) { if (v) x.select(String(v)); }
      } catch { skipped.push(field.name); }
    }
  }
  const pages = doc.getPages();
  for (const a of anns) {
    const page = pages[a.page], g = geos[a.page];
    if (!page || !g) continue;
    const colour = hex(a.color);
    const seg = (x1: number, y1: number, x2: number, y2: number, thickness: number) => {
      const [ax, ay] = toUser(g, x1, y1), [bx, by] = toUser(g, x2, y2);
      page.drawLine({ start: { x: ax, y: ay }, end: { x: bx, y: by }, thickness, color: colour, lineCap: LineCapStyle.Round });
    };
    if (a.kind === "highlight") for (const r of a.rects ?? []) page.drawRectangle({ ...boxOf(g, r), color: colour, opacity: a.opacity ?? 0.45, blendMode: BlendMode.Multiply });
    else if (a.kind === "underline") for (const r of a.rects ?? []) seg(r.x, r.y + r.h - 1, r.x + r.w, r.y + r.h - 1, 1.2);
    else if (a.kind === "strike") for (const r of a.rects ?? []) seg(r.x, r.y + r.h / 2, r.x + r.w, r.y + r.h / 2, 1.2);
    else if (a.kind === "ink" && a.pts) for (let i = 1; i < a.pts.length; i++) seg(a.pts[i - 1][0], a.pts[i - 1][1], a.pts[i][0], a.pts[i][1], a.width);
    else if (a.kind === "line" || a.kind === "arrow") {
      const [[x1, y1], [x2, y2]] = a.pts ?? [[a.x, a.y], [a.x + a.w, a.y + a.h]];
      seg(x1, y1, x2, y2, a.width);
      if (a.kind === "arrow") {
        const ang = Math.atan2(y2 - y1, x2 - x1), len = 6 + a.width * 2;
        for (const d of [0.5, -0.5]) seg(x2, y2, x2 - len * Math.cos(ang - d), y2 - len * Math.sin(ang - d), a.width);
      }
    } else if (a.kind === "rect") page.drawRectangle({ ...boxOf(g, a), borderColor: colour, borderWidth: a.width, color: a.fill ? hex(a.fill) : undefined, opacity: a.fill ? 1 : undefined });
    else if (a.kind === "ellipse") {
      const b = boxOf(g, a);
      page.drawEllipse({ x: b.x + b.width / 2, y: b.y + b.height / 2, xScale: b.width / 2, yScale: b.height / 2, borderColor: colour, borderWidth: a.width, color: a.fill ? hex(a.fill) : undefined });
    } else if (a.kind === "text" || a.kind === "note" || a.kind === "stamp" || a.kind === "image") {
      let data: Uint8Array, w = a.w, h = a.h, png = true;
      if (a.kind === "image") {
        const m = /^data:image\/(png|jpe?g);base64,(.*)$/.exec(a.src ?? "");
        if (!m) continue;
        data = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)); png = m[1] === "png";
      } else {
        const art = await textPng({ text: a.text ?? "", family: a.font || "Arial", size: a.size ?? 14, color: a.color, bold: a.bold || a.kind === "stamp", italic: a.italic, w: a.kind === "text" ? a.w : a.w, h: a.kind === "stamp" ? a.h : undefined, center: a.kind === "stamp", bg: a.kind === "note" ? "#fff3a3" : undefined, border: a.kind === "stamp" ? a.color : undefined, pad: a.kind === "text" ? 0 : a.kind === "note" ? 6 : 4 });
        data = art.data; w = art.w; h = art.h;
      }
      const img = png ? await doc.embedPng(data) : await doc.embedJpg(data);
      const [ox, oy] = toUser(g, a.x, a.y + h);
      page.drawImage(img, { x: ox, y: oy, width: w, height: h, rotate: degrees(g.rotate) });
    }
  }
  for (const a of anns) {
    if (a.kind !== "link" || !a.src) continue;
    const page = pages[a.page], g = geos[a.page];
    if (!page || !g) continue;
    const b = boxOf(g, a);
    const target = /^#page=(\d+)$/.exec(a.src);
    const entry: Record<string, any> = { Type: "Annot", Subtype: "Link", Rect: [b.x, b.y, b.x + b.width, b.y + b.height], Border: [0, 0, 0] };
    if (target && pages[Number(target[1]) - 1]) entry.Dest = doc.context.obj([pages[Number(target[1]) - 1].ref, PDFName.of("Fit")]);
    else entry.A = doc.context.obj({ Type: "Action", S: "URI", URI: PDFString.of(a.src) });
    page.node.addAnnot(doc.context.register(doc.context.obj(entry)));
  }
  await applyDeco(doc, geos, deco);
  if (deco.flatten && form.length) { try { doc.getForm().flatten(); } catch { skipped.push("(form could not be flattened)"); } }
  if (deco.meta) { doc.setTitle(deco.meta.title); doc.setAuthor(deco.meta.author); doc.setSubject(deco.meta.subject); doc.setKeywords(deco.meta.keywords.split(",").map((k) => k.trim()).filter(Boolean)); }
  if (deco.sanitize) { doc.setTitle(""); doc.setAuthor(""); doc.setSubject(""); doc.setKeywords([]); doc.setCreator(""); doc.setProducer("Mavin PDF"); doc.catalog.delete(PDFName.of("Metadata")); }
  if (final && deco.protect?.user) {
    await doc.encrypt({ userPassword: deco.protect.user, ownerPassword: deco.protect.owner || `${deco.protect.user}-${uid()}`, permissions: { printing: deco.protect.print ? "highResolution" : false, copying: deco.protect.copy, modifying: deco.protect.modify, annotating: true, fillingForms: true, contentAccessibility: true, documentAssembly: deco.protect.modify } });
  }
  return { data: await doc.save(), skipped };
}

/** Page colour goes behind the page's own content; the rest is drawn on top as pictures so any font or language works. */
async function applyDeco(doc: PDFDocument, geos: Geo[], deco: Deco) {
  const pages = doc.getPages();
  const draw = async (page: (typeof pages)[number], g: Geo, art: TextArt, vx: number, vy: number, angle = 0, opacity = 1) => {
    const t = await textPng(art);
    const img = await doc.embedPng(t.data);
    let ox = vx, oy = vy + t.h;
    if (angle) { // vx,vy is where the picture's centre goes; turn it about that centre
      const th = (angle * Math.PI) / 180, lx = -t.w / 2, ly = t.h / 2;
      ox = vx + lx * Math.cos(th) + ly * Math.sin(th); oy = vy - lx * Math.sin(th) + ly * Math.cos(th);
    }
    const [ux, uy] = toUser(g, ox, oy);
    pages[pages.indexOf(page)].drawImage(img, { x: ux, y: uy, width: t.w, height: t.h, rotate: degrees(g.rotate + angle), opacity });
    return t;
  };
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i], g = geos[i]; if (!g) continue;
    if (deco.background) {
      const [r, gr, b] = (() => { const c = hex(deco.background!); return [c.red, c.green, c.blue]; })();
      const { x0, y0, x1, y1 } = g;
      const stream = doc.context.register(doc.context.stream(`q ${r} ${gr} ${b} rg ${x0} ${y0} ${x1 - x0} ${y1 - y0} re f Q\n`));
      const old = page.node.get(PDFName.of("Contents"));
      const list = old instanceof PDFArray ? old.asArray() : old ? [old] : [];
      page.node.set(PDFName.of("Contents"), doc.context.obj([stream, ...list]));
    }
    const w = deco.watermark;
    if (w?.text) await draw(page, g, { text: w.text, family: "Arial", size: w.size, color: w.color, bold: true }, g.vw / 2, g.vh / 2, w.angle, w.opacity);
    const size = deco.hfSize ?? 10;
    for (const [row, y] of [[deco.header, 24], [deco.footer, g.vh - 24 - size * 1.25]] as const) {
      if (!row) continue;
      for (let k = 0; k < 3; k++) {
        const text = decoText(row[k] ?? "", i + 1, pages.length); if (!text) continue;
        const art = { text, family: "Arial", size, color: "#333333" };
        const probe = await textPng(art);
        const x = k === 0 ? 36 : k === 1 ? (g.vw - probe.w) / 2 : g.vw - 36 - probe.w;
        await draw(page, g, art, x, y);
      }
    }
  }
}

// ── Whole-page changes: each takes a PDF and gives back a changed one ──
const load = (b: Uint8Array) => PDFDocument.load(b, { updateMetadata: false, password: pdfPassword });
export async function rotatePages(b: Uint8Array, idx: number[], delta: number) {
  const d = await load(b); const pages = d.getPages();
  for (const i of idx) pages[i]?.setRotation(degrees((((pages[i].getRotation().angle + delta) % 360) + 360) % 360));
  return d.save();
}
export async function deletePages(b: Uint8Array, idx: number[]) {
  const d = await load(b);
  for (const i of [...idx].sort((x, y) => y - x)) d.removePage(i);
  return d.save();
}
export async function extractPages(b: Uint8Array, idx: number[]) {
  const src = await load(b), out = await PDFDocument.create();
  for (const p of await out.copyPages(src, [...idx].sort((x, y) => x - y))) out.addPage(p);
  return out.save();
}
export async function splitPages(b: Uint8Array, every: number) {
  const src = await load(b), n = src.getPageCount(), files: Uint8Array[] = [];
  for (let at = 0; at < n; at += every) files.push(await extractPages(b, Array.from({ length: Math.min(every, n - at) }, (_, k) => at + k)));
  return files;
}
export async function blankPage(b: Uint8Array, after: number, size: [number, number]) {
  const d = await load(b); d.insertPage(after + 1, size); return d.save();
}
export async function insertPdf(b: Uint8Array, other: Uint8Array, after: number) {
  const d = await load(b), o = await load(other);
  (await d.copyPages(o, o.getPageIndices())).forEach((p, k) => d.insertPage(after + 1 + k, p));
  return d.save();
}
/** Moves the chosen pages so they sit before page `to` (counted in the original order). */
export async function movePages(b: Uint8Array, idx: number[], to: number) {
  const d = await load(b); const pages = d.getPages(), set = new Set(idx);
  const moving = pages.filter((_, i) => set.has(i)), rest = pages.filter((_, i) => !set.has(i));
  const at = pages.slice(0, to).filter((_, i) => !set.has(i)).length;
  const order = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  for (let i = pages.length - 1; i >= 0; i--) d.removePage(i);
  order.forEach((p) => d.addPage(p));
  return d.save();
}
export async function cropPages(b: Uint8Array, idx: number[], geos: Geo[], m: { top: number; bottom: number; left: number; right: number }) {
  const d = await load(b); const pages = d.getPages();
  for (const i of idx) {
    const g = geos[i]; if (!g) continue;
    const [ax, ay] = toUser(g, m.left, m.top), [bx, by] = toUser(g, g.vw - m.right, g.vh - m.bottom);
    pages[i].setCropBox(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
  }
  return d.save();
}


/** Pages that had areas blacked out come back as pictures, so the hidden words are really gone. */
export async function replacePagesWithImages(b: Uint8Array, items: { page: number; jpeg: Uint8Array; w: number; h: number }[]) {
  const d = await load(b);
  for (const it of items) {
    d.removePage(it.page);
    const page = d.insertPage(it.page, [it.w, it.h]);
    page.drawImage(await d.embedJpg(it.jpeg), { x: 0, y: 0, width: it.w, height: it.h });
  }
  return d.save();
}

/** Makes the pictures inside a PDF smaller. Only ordinary JPEG pictures are touched. */
export async function compressPdf(b: Uint8Array, quality: number, maxSide: number): Promise<{ data: Uint8Array; images: number }> {
  const d = await load(b); const ctx = d.context; let images = 0;
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    if (dict.get(PDFName.of("Subtype")) !== PDFName.of("Image")) continue;
    const f = dict.get(PDFName.of("Filter"));
    const jpeg = f === PDFName.of("DCTDecode") || (f instanceof PDFArray && f.size() === 1 && f.get(0) === PDFName.of("DCTDecode"));
    if (!jpeg || dict.has(PDFName.of("SMask")) || dict.has(PDFName.of("Mask")) || dict.has(PDFName.of("Decode"))) continue;
    try {
      const bmp = await createImageBitmap(new Blob([obj.contents as BlobPart], { type: "image/jpeg" }));
      const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
      const c = document.createElement("canvas"); c.width = w; c.height = h;
      c.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
      const out = new Uint8Array(await (await new Promise<Blob>((done) => c.toBlob((x) => done(x!), "image/jpeg", quality))).arrayBuffer());
      if (out.length >= obj.contents.length * 0.9) continue;
      ctx.assign(ref, PDFRawStream.of(ctx.obj({ Type: "XObject", Subtype: "Image", Width: w, Height: h, ColorSpace: "DeviceRGB", BitsPerComponent: 8, Filter: "DCTDecode" }) as any, out));
      images++;
    } catch { /* leave this picture as it is */ }
  }
  return { data: await d.save({ useObjectStreams: true }), images };
}

/** One page per picture, each page the size of its picture (fitted inside A4). */
export async function picturesToPdf(files: { data: Uint8Array; png: boolean }[]) {
  const d = await PDFDocument.create();
  for (const f of files) {
    const img = f.png ? await d.embedPng(f.data) : await d.embedJpg(f.data);
    const k = Math.min(1, 595 / img.width, 842 / img.height) * (img.width > 595 || img.height > 842 ? 1 : 1);
    const w = img.width * k, h = img.height * k;
    d.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
  }
  return d.save();
}
