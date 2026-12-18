/**
 * Every PDF job that needs no screen: bytes in, bytes out.
 * Places on a page are given the way a person sees it, as fractions from its
 * left and top, whatever way the PDF itself is turned.
 */
import { degrees, PDFCheckBox, PDFDocument, PDFDropdown, PDFOptionList, PDFRadioGroup, PDFTextField, rgb, StandardFonts } from "@cantoo/pdf-lib";
import type { PDFPage } from "@cantoo/pdf-lib";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export async function open(bytes: Uint8Array) {
  try {
    return await PDFDocument.load(bytes);
  } catch (e) {
    if (/encrypted/i.test((e as Error).message)) throw new Error("This PDF has a password. Use Unlock PDF first.");
    throw new Error("That file isn't a PDF this tool can read.");
  }
}

/** The page as seen: its size in points after its own rotation. */
function view(page: PDFPage) {
  const box = page.getCropBox();
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  const sideways = turn === 90 || turn === 270;
  return { ...box, turn, vw: sideways ? box.height : box.width, vh: sideways ? box.width : box.height };
}

/** A point the person sees (points from the left and the bottom) as the PDF counts it. */
export function onPage(page: PDFPage, vx: number, vy: number) {
  const v = view(page);
  if (v.turn === 90) return { x: v.x + v.width - vy, y: v.y + vx };
  if (v.turn === 180) return { x: v.x + v.width - vx, y: v.y + v.height - vy };
  if (v.turn === 270) return { x: v.x + vy, y: v.y + v.height - vx };
  return { x: v.x + vx, y: v.y + vy };
}

/** Where to draw something so that it sits upright in this box. */
function place(page: PDFPage, box: Box) {
  const v = view(page);
  const width = box.w * v.vw;
  const height = box.h * v.vh;
  return { ...onPage(page, box.x * v.vw, v.vh - (box.y + box.h) * v.vh), width, height, rotate: degrees(v.turn) };
}

/** "1-3,5" → [[0,1,2],[4]]: one group for each part. */
export function ranges(spec: string, total: number): number[][] {
  const parts = spec.replace(/\s+/g, "").split(",").filter(Boolean);
  if (!parts.length) throw new Error("Write the pages, like 1-3,5.");
  return parts.map((part) => {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) throw new Error("Write the pages like 1-3,5.");
    const from = Number(m[1]);
    const to = Number(m[2] ?? m[1]);
    if (from < 1 || to < from || to > total) throw new Error(`This file has ${total} page${total === 1 ? "" : "s"}.`);
    return Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i);
  });
}

async function pick(source: PDFDocument, pages: number[]) {
  const out = await PDFDocument.create();
  for (const page of await out.copyPages(source, pages)) out.addPage(page);
  return out;
}

export async function merge(files: Uint8Array[]) {
  const out = await PDFDocument.create();
  for (const bytes of files) {
    const source = await open(bytes);
    for (const page of await out.copyPages(source, source.getPageIndices())) out.addPage(page);
  }
  return out.save();
}

/** One new file for each group of pages. */
export async function split(bytes: Uint8Array, groups: number[][]) {
  const source = await open(bytes);
  const out: Uint8Array[] = [];
  for (const group of groups) out.push(await (await pick(source, group)).save());
  return out;
}

/** The pages to keep, in their new order, each with any extra quarter turns. */
export async function organize(bytes: Uint8Array, plan: { page: number; turns: number }[]) {
  if (!plan.length) throw new Error("Keep at least one page.");
  const out = await pick(await open(bytes), plan.map((p) => p.page));
  out.getPages().forEach((page, i) => page.setRotation(degrees((page.getRotation().angle + plan[i].turns * 90) % 360)));
  return out.save();
}

/** Pages from several files, in the order given, each with any extra quarter turns. */
export async function assemble(files: Uint8Array[], plan: { src: number; page: number; turns: number }[]) {
  if (!plan.length) throw new Error("Keep at least one page.");
  const out = await PDFDocument.create();
  const sources = new Map<number, PDFDocument>();
  for (const { src, page, turns } of plan) {
    if (!sources.has(src)) sources.set(src, await open(files[src]));
    const [copy] = await out.copyPages(sources.get(src)!, [page]);
    copy.setRotation(degrees((copy.getRotation().angle + turns * 90) % 360));
    out.addPage(copy);
  }
  return out.save();
}

/** Pictures (JPEG or PNG) one to a page. With `size` the page is that many points; otherwise A4, turned to suit. */
export async function fromPictures(pictures: { bytes: Uint8Array; size?: [number, number] }[]) {
  const out = await PDFDocument.create();
  for (const { bytes, size } of pictures) {
    const image = bytes[0] === 0x89 ? await out.embedPng(bytes) : await out.embedJpg(bytes);
    if (size) {
      out.addPage(size).drawImage(image, { x: 0, y: 0, width: size[0], height: size[1] });
      continue;
    }
    const [pw, ph] = image.width > image.height ? [841.89, 595.28] : [595.28, 841.89];
    const margin = 22;
    const scale = Math.min((pw - 2 * margin) / image.width, (ph - 2 * margin) / image.height);
    const [w, h] = [image.width * scale, image.height * scale];
    out.addPage([pw, ph]).drawImage(image, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
  }
  return out.save();
}

const plainText = (text: string) => {
  // The PDF's built-in lettering has English and western European letters only.
  if (/[^\x20-\x7E\xA0-\xFF]/.test(text)) throw new Error("Use English letters and numbers here.");
  return text;
};

export async function watermark(bytes: Uint8Array, options: { text: string; opacity: number; size: number; diagonal: boolean }) {
  const text = plainText(options.text.trim());
  if (!text) throw new Error("Type the watermark words.");
  const doc = await open(bytes);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const page of doc.getPages()) {
    const v = view(page);
    const angle = options.diagonal ? Math.atan2(v.vh, v.vw) : 0;
    // Shrunk if need be so the whole line stays on the page.
    const room = Math.hypot(v.vw * Math.cos(angle), v.vh * Math.sin(angle)) * 0.85;
    const size = Math.min(options.size, (room / font.widthOfTextAtSize(text, 100)) * 100);
    const half = font.widthOfTextAtSize(text, size) / 2;
    const rise = size * 0.35;
    const start = onPage(page, v.vw / 2 - half * Math.cos(angle) + rise * Math.sin(angle), v.vh / 2 - half * Math.sin(angle) - rise * Math.cos(angle));
    page.drawText(text, { ...start, size, font, color: rgb(0.45, 0.45, 0.45), opacity: options.opacity, rotate: degrees((angle * 180) / Math.PI + v.turn) });
  }
  return doc.save();
}

export type NumberPlace = "bottom-centre" | "bottom-right" | "bottom-left" | "top-centre" | "top-right" | "top-left";

export async function numberPages(bytes: Uint8Array, options: { place: NumberPlace; style: "n" | "page-n" | "n-of-total"; start: number }) {
  const doc = await open(bytes);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const last = options.start + pages.length - 1;
  pages.forEach((page, i) => {
    const n = options.start + i;
    const text = options.style === "n" ? `${n}` : options.style === "page-n" ? `Page ${n}` : `${n} of ${last}`;
    const v = view(page);
    const width = font.widthOfTextAtSize(text, 11);
    const [row, column] = options.place.split("-");
    const vx = column === "left" ? 28 : column === "right" ? v.vw - 28 - width : (v.vw - width) / 2;
    const vy = row === "top" ? v.vh - 28 : 20;
    page.drawText(text, { ...onPage(page, vx, vy), size: 11, font, color: rgb(0.1, 0.1, 0.1), rotate: degrees(v.turn) });
  });
  return doc.save();
}

/** Keeps only the boxed part of one page, or of every page. */
export async function crop(bytes: Uint8Array, box: Box, only?: number) {
  const doc = await open(bytes);
  doc.getPages().forEach((page, i) => {
    if (only !== undefined && i !== only) return;
    const v = view(page);
    const a = onPage(page, box.x * v.vw, v.vh - box.y * v.vh);
    const b = onPage(page, (box.x + box.w) * v.vw, v.vh - (box.y + box.h) * v.vh);
    page.setCropBox(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  });
  return doc.save();
}

/** Puts a signature (a PNG) in the box on the chosen pages. */
export async function sign(bytes: Uint8Array, png: Uint8Array, box: Box, pages: number[]) {
  const doc = await open(bytes);
  const image = await doc.embedPng(png);
  for (const i of pages) {
    const page = doc.getPage(i);
    const spot = place(page, box);
    // The signature keeps its own shape inside the box.
    const scale = Math.min(spot.width / image.width, spot.height / image.height);
    page.drawImage(image, { x: spot.x, y: spot.y, width: image.width * scale, height: image.height * scale, rotate: spot.rotate });
  }
  return doc.save();
}

// ── Forms ──

export interface Field extends Box {
  page: number;
  type: "text" | "check";
}

/** A word or run of text on a page, as fractions of the page as seen. */
export type Word = Box & { text: string };

/** Blanks written as ____ or ....., "Name:" with nothing after it, and empty tick boxes. */
export function blanksInText(words: Word[], page: number): Field[] {
  const found: Field[] = [];
  for (const word of words) {
    const each = word.w / Math.max(1, word.text.length);
    for (const m of word.text.matchAll(/_{3,}|\.{6,}/g)) {
      found.push({ page, type: "text", x: word.x + m.index * each, y: word.y - word.h * 0.25, w: m[0].length * each, h: word.h * 1.25 });
    }
    for (const m of word.text.matchAll(/[☐□❏]|\[ {1,3}\]/g)) {
      found.push({ page, type: "check", x: word.x + m.index * each, y: word.y, w: Math.min(word.h * 0.75, m[0].length * each * 1.2), h: word.h });
    }
    if (/[:：]\s*$/.test(word.text) && word.text.trim().length > 1) {
      const end = word.x + word.w;
      const next = words.filter((o) => o !== word && o.text.trim() && Math.abs(o.y - word.y) < word.h * 0.6 && o.x >= end - 0.005).sort((a, b) => a.x - b.x)[0];
      const stop = next ? next.x - 0.01 : 0.93;
      if (stop - end >= 0.12) found.push({ page, type: "text", x: end + 0.008, y: word.y - word.h * 0.2, w: Math.min(stop - end - 0.01, 0.55), h: word.h * 1.3 });
    }
  }
  return found;
}

/** Ruled writing lines in a picture of the page: long, thin, with clear space above. */
export function blanksInPicture(image: { data: Uint8ClampedArray; width: number; height: number }, page: number): Field[] {
  const { data, width, height } = image;
  const dark = (x: number, y: number) => data[(y * width + x) * 4] * 0.3 + data[(y * width + x) * 4 + 1] * 0.59 + data[(y * width + x) * 4 + 2] * 0.11 < 140;
  const above = Math.max(8, Math.round(height * 0.016));
  const lines: { from: number; to: number; top: number; bottom: number }[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!dark(x, y)) continue;
      let end = x;
      while (end + 1 < width && dark(end + 1, y)) end++;
      if (end - x >= width * 0.09) {
        const same = lines.find((l) => y - l.bottom <= 1 && x <= l.to && end >= l.from);
        if (same) same.bottom = y;
        else lines.push({ from: x, to: end, top: y, bottom: y });
      }
      x = end;
    }
  }
  return lines
    .filter((l) => {
      if (l.bottom - l.top > Math.max(3, height * 0.004) || l.top - above < 0) return false;
      let ink = 0;
      for (let y = l.top - above; y < l.top - 1; y++) for (let x = l.from; x <= l.to; x++) if (dark(x, y)) ink++;
      return ink < (l.to - l.from) * above * 0.025;
    })
    .map((l) => ({ page, type: "text" as const, x: l.from / width, y: (l.top - above) / height, w: (l.to - l.from) / width, h: above / height }));
}

/** Both kinds together, without two boxes on the same blank. */
export function mergeFields(first: Field[], more: Field[]) {
  const overlaps = (a: Field, b: Field) =>
    a.page === b.page && Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > Math.min(a.w, b.w) * 0.4 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > Math.min(a.h, b.h) * 0.3;
  const all = [...first];
  for (const f of more) if (!all.some((g) => overlaps(f, g))) all.push(f);
  return all.sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
}

/** Adds boxes that can be typed into or ticked in any PDF reader. */
export async function makeFillable(bytes: Uint8Array, fields: Field[]) {
  if (!fields.length) throw new Error("Add at least one box.");
  const doc = await open(bytes);
  const form = doc.getForm();
  const taken = new Set(form.getFields().map((f) => f.getName()));
  let n = 0;
  for (const field of fields) {
    let name: string;
    do name = `${field.type === "check" ? "tick" : "field"}_${++n}`;
    while (taken.has(name));
    const page = doc.getPage(field.page);
    const spot = { ...place(page, field), borderWidth: 0, backgroundColor: rgb(0.9, 0.93, 1) };
    if (field.type === "check") form.createCheckBox(name).addToPage(page, { ...spot, borderWidth: 1 });
    else {
      const input = form.createTextField(name);
      input.addToPage(page, spot);
      input.setFontSize(Math.max(7, Math.min(12, Math.round(spot.height * 0.65))));
    }
  }
  return doc.save();
}

export interface FormEntry {
  name: string;
  type: "text" | "check" | "choice";
  value: string;
  options?: string[];
}

export async function readForm(bytes: Uint8Array): Promise<FormEntry[]> {
  const doc = await open(bytes);
  return doc.getForm().getFields().flatMap((f): FormEntry[] => {
    const name = f.getName();
    if (f instanceof PDFTextField) return [{ name, type: "text", value: f.getText() ?? "" }];
    if (f instanceof PDFCheckBox) return [{ name, type: "check", value: f.isChecked() ? "yes" : "" }];
    if (f instanceof PDFDropdown || f instanceof PDFOptionList) return [{ name, type: "choice", value: f.getSelected()[0] ?? "", options: f.getOptions() }];
    if (f instanceof PDFRadioGroup) return [{ name, type: "choice", value: f.getSelected() ?? "", options: f.getOptions() }];
    return [];
  });
}

/** Writes the answers in; `lock` turns them into ordinary print that can't be changed. */
export async function fillForm(bytes: Uint8Array, values: Record<string, string>, lock: boolean) {
  const doc = await open(bytes);
  const form = doc.getForm();
  for (const f of form.getFields()) {
    const value = values[f.getName()];
    if (value === undefined) continue;
    if (f instanceof PDFTextField) f.setText(value ? plainText(value.replace(/\r?\n/g, " ")) : undefined);
    else if (f instanceof PDFCheckBox) value ? f.check() : f.uncheck();
    else if ((f instanceof PDFDropdown || f instanceof PDFOptionList || f instanceof PDFRadioGroup) && value) f.select(value);
  }
  if (lock) form.flatten();
  return doc.save();
}

// ── Word ──

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes: Uint8Array) => (bytes.reduce((c, b) => crcTable[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

/** A zip with nothing squeezed, which is all a .docx needs. */
function zip(files: [string, string][]) {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const index: Uint8Array[] = [];
  let offset = 0;
  const record = (size: number, write: (v: DataView) => void) => {
    const bytes = new Uint8Array(size);
    write(new DataView(bytes.buffer));
    return bytes;
  };
  for (const [name, content] of files) {
    const n = encoder.encode(name);
    const data = encoder.encode(content);
    const crc = crc32(data);
    const common = (v: DataView, at: number) => {
      v.setUint16(at, 20, true);
      v.setUint16(at + 2, 0x800, true);
      v.setUint32(at + 10, crc, true);
      v.setUint32(at + 14, data.length, true);
      v.setUint32(at + 18, data.length, true);
      v.setUint16(at + 22, n.length, true);
    };
    const local = record(30, (v) => (v.setUint32(0, 0x04034b50, true), common(v, 4)));
    const central = record(46, (v) => (v.setUint32(0, 0x02014b50, true), v.setUint16(4, 20, true), common(v, 6), v.setUint32(42, offset, true)));
    parts.push(local, n, data);
    index.push(central, n);
    offset += local.length + n.length + data.length;
  }
  const indexSize = index.reduce((s, p) => s + p.length, 0);
  const end = record(22, (v) => {
    v.setUint32(0, 0x06054b50, true);
    v.setUint16(8, files.length, true);
    v.setUint16(10, files.length, true);
    v.setUint32(12, indexSize, true);
    v.setUint32(16, offset, true);
  });
  const all = [...parts, ...index, end];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) out.set(p, at), (at += p.length);
  return out;
}

/** A Word file with the words of each page, one paragraph per line. */
export function toWord(pages: string[][]) {
  const escape = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const body = pages
    .map((lines, i) => {
      const paragraphs = lines.map((line) => `<w:p><w:r><w:t xml:space="preserve">${escape(line)}</w:t></w:r></w:p>`).join("");
      return (i ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : "") + paragraphs;
    })
    .join("");
  return zip([
    ["[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ["_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ["word/document.xml", `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`],
  ]);
}
