/**
 * Mavin PDF: changing a PDF into Word, Excel, PowerPoint, pictures or text, and those files into a PDF.
 * Text comes from the PDF itself; a scanned page (no text inside) is read by the OCR engine in pdf-ocr.ts.
 */
import { PDFDocument } from "@cantoo/pdf-lib";

export interface Part { s: string; x: number; w: number }
export interface Line { text: string; x: number; y: number; w: number; h: number; parts: Part[] }
export interface PageLines { lines: Line[]; w: number; h: number; scanned: boolean }
/** Reads a picture of a page (canvas) and gives back its lines, in points from the top-left corner. */
export type Reader = (canvas: HTMLCanvasElement, scale: number) => Promise<Line[]>;

const RTL = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
export const isRtl = (s: string) => { const r = (s.match(new RegExp(RTL, "g")) ?? []).length; return r > 0 && r >= s.replace(/[\s\d\p{P}]/gu, "").length / 2; };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Draws one page of the PDF on a canvas. */
export async function renderPage(doc: any, n: number, scale: number, background = "#ffffff") {
  const page = await doc.getPage(n + 1), v = page.getViewport({ scale });
  const canvas = document.createElement("canvas"); canvas.width = Math.ceil(v.width); canvas.height = Math.ceil(v.height);
  await page.render({ canvasContext: canvas.getContext("2d")!, viewport: v, annotationMode: 2, background } as any).promise;
  return canvas;
}

/** The text of one page grouped into lines. When the page has none, the picture is read instead. */
export async function pageLines(doc: any, n: number, read?: Reader): Promise<PageLines> {
  const page = await doc.getPage(n + 1), v = page.getViewport({ scale: 1 }), t = v.transform as number[];
  const content = await page.getTextContent();
  const items: { s: string; x: number; y: number; w: number; h: number }[] = [];
  for (const it of content.items as any[]) {
    if (!it.str || !it.str.trim()) continue;
    const m = it.transform as number[], x = t[0] * m[4] + t[2] * m[5] + t[4], y = t[1] * m[4] + t[3] * m[5] + t[5];
    const h = Math.max(2, Math.hypot(m[2], m[3]) * Math.abs(t[0] || 1)), w = Math.abs(it.width * (t[0] || 1));
    items.push({ s: it.str, x, y, w, h });
  }
  let lines = group(items);
  let scanned = false;
  if (!lines.length && read) {
    scanned = true;
    const scale = 2.5, canvas = await renderPage(doc, n, scale);
    lines = await read(canvas, scale);
  }
  return { lines, w: v.width, h: v.height, scanned };
}

function group(items: { s: string; x: number; y: number; w: number; h: number }[]): Line[] {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x), rows: typeof items[] = [];
  for (const it of sorted) {
    const row = rows.find((r) => Math.abs(r[0].y - it.y) < Math.max(r[0].h, it.h) * 0.45);
    if (row) row.push(it); else rows.push([it]);
  }
  return rows.map((r) => {
    r.sort((a, b) => a.x - b.x);
    const parts: Part[] = r.map((i) => ({ s: i.s, x: i.x, w: i.w }));
    const h = Math.max(...r.map((i) => i.h)), y = r.reduce((s, i) => s + i.y, 0) / r.length;
    let text = "";
    r.forEach((i, k) => { if (k) { const gap = i.x - (r[k - 1].x + r[k - 1].w); if (gap > h * 0.18 && !/\s$/.test(text) && !/^\s/.test(i.s)) text += " "; } text += i.s; });
    return { text: text.trim(), x: r[0].x, y, w: r[r.length - 1].x + r[r.length - 1].w - r[0].x, h, parts };
  }).filter((l) => l.text).sort((a, b) => a.y - b.y);
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 12; };
export const plainText = (pages: PageLines[]) => pages.map((p) => p.lines.map((l) => l.text).join("\n")).join("\n\n");

// ── To Word ──
export async function toWord(pages: PageLines[]): Promise<Blob> {
  const body = median(pages.flatMap((p) => p.lines.map((l) => l.h)));
  const widest = Math.max(1, ...pages.flatMap((p) => p.lines.map((l) => l.w)));
  const html: string[] = [];
  pages.forEach((p, pi) => {
    let para: string[] = [], last: Line | null = null, rtl = false;
    const flush = () => { if (para.length) html.push(`<p${rtl ? ' dir="rtl" style="text-align:right"' : ""}>${para.join(" ")}</p>`); para = []; };
    for (const l of p.lines) {
      const ratio = l.h / body;
      if (ratio >= 1.3) { flush(); html.push(`<h${ratio >= 1.7 ? 1 : 2}${isRtl(l.text) ? ' dir="rtl" style="text-align:right"' : ""}>${esc(l.text)}</h${ratio >= 1.7 ? 1 : 2}>`); last = null; continue; }
      const gap = last ? l.y - last.y : 0;
      const newPara = !last || gap > Math.max(last.h, l.h) * 1.7 || (/[.:?!۔؟]$/.test(last.text) && last.w < widest * 0.8) || Math.abs(l.x - last.x) > body * 3;
      if (newPara) { flush(); rtl = isRtl(l.text); }
      para.push(esc(l.text)); last = l;
    }
    flush();
    if (pi < pages.length - 1) html.push('<div style="page-break-after:always"></div>');
  });
  const HTMLtoDOCX = (await import("html-to-docx")).default as any;
  const out = await HTMLtoDOCX(`<!DOCTYPE html><html><body>${html.join("")}</body></html>`, null, { table: { row: { cantSplit: true } } });
  return out instanceof Blob ? out : new Blob([out], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

// ── To Excel ──
const colName = (i: number) => { let s = ""; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
const num = /^[-+]?\(?\$?\s?\d{1,3}(,\d{3})*(\.\d+)?\)?%?$|^[-+]?\d+(\.\d+)?$/;
const asNumber = (s: string) => { const t = s.trim(); if (!num.test(t) || t.endsWith("%")) return null; const neg = /^\(.*\)$/.test(t); const v = Number(t.replace(/[(),$\s]/g, "")); return Number.isFinite(v) ? (neg ? -v : v) : null; };

/** Each page becomes a sheet. Words that sit far apart on a line go into separate cells, and cells that line up share a column. */
export async function toExcel(pages: PageLines[]): Promise<Blob> {
  const JSZip = (await import("jszip")).default, zip = new JSZip();
  const sheets = pages.map((p) => {
    const rows = p.lines.map((l) => {
      const cells: { x: number; s: string }[] = [];
      l.parts.forEach((pt, k) => {
        const prev = l.parts[k - 1];
        if (prev && pt.x - (prev.x + prev.w) < l.h * 1.1 && cells.length) { const c = cells[cells.length - 1]; c.s += (/\s$/.test(c.s) || /^\s/.test(pt.s) || pt.x - (prev.x + prev.w) < l.h * 0.18 ? "" : " ") + pt.s; }
        else cells.push({ x: pt.x, s: pt.s });
      });
      return cells.map((c) => ({ x: c.x, s: c.s.trim() })).filter((c) => c.s);
    });
    const xs = rows.flat().map((c) => c.x).sort((a, b) => a - b), cols: number[] = [];
    for (const x of xs) if (!cols.length || x - cols[cols.length - 1] > 14) cols.push(x);
    const colOf = (x: number) => { let best = 0; for (let i = 0; i < cols.length; i++) if (Math.abs(cols[i] - x) <= Math.abs(cols[best] - x)) best = i; return best; };
    return rows.map((r) => { const m = new Map<number, string>(); for (const c of r) { const k = colOf(c.x); m.set(k, m.has(k) ? `${m.get(k)} ${c.s}` : c.s); } return m; });
  });
  const files = sheets.length ? sheets : [[]];
  zip.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${files.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file("xl/workbook.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${files.map((_, i) => `<sheet name="Page ${i + 1}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${files.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`);
  files.forEach((rows, i) => {
    const data = rows.map((m, r) => `<row r="${r + 1}">${[...m.entries()].sort((a, b) => a[0] - b[0]).map(([c, s]) => { const v = asNumber(s), ref = `${colName(c)}${r + 1}`; return v !== null ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")}</t></is></c>`; }).join("")}</row>`).join("");
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${data}</sheetData></worksheet>`);
  });
  return zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

// ── To PowerPoint and pictures ──
const blobOf = (c: HTMLCanvasElement, type: string, q?: number) => new Promise<Blob>((d) => c.toBlob((b) => d(b!), type, q));
const dataOf = (c: HTMLCanvasElement) => c.toDataURL("image/jpeg", 0.9);

/** Every page becomes a slide holding the page picture; the page's words go into the slide notes. */
export async function toPowerPoint(doc: any, pages: PageLines[], progress: (n: number) => void): Promise<Blob> {
  const { exportPptx } = await import("./slides-io.ts");
  const slides = [];
  for (let i = 0; i < doc.numPages; i++) {
    progress(i + 1);
    const c = await renderPage(doc, i, 2), w = pages[i]?.w ?? c.width / 2, h = pages[i]?.h ?? c.height / 2;
    slides.push({ id: `s${i}`, bg: "#ffffff", notes: (pages[i]?.lines ?? []).map((l) => l.text).join("\n"), transition: "none", els: [{ id: `p${i}`, type: "image" as const, x: 0, y: 0, w: w * 96 / 72, h: h * 96 / 72, src: dataOf(c) }], px: [w * 96 / 72, h * 96 / 72] });
  }
  const w = slides[0]?.px[0] ?? 960, h = slides[0]?.px[1] ?? 540;
  return exportPptx({ w, h, theme: { name: "Office", bg: "#ffffff", fg: "#222222" }, slides: slides.map(({ px: _px, ...s }) => s) } as any);
}

export async function toPictures(doc: any, png: boolean, dpi: number, name: string, progress: (n: number) => void): Promise<{ blob: Blob; file: string }> {
  const ext = png ? "png" : "jpg", type = png ? "image/png" : "image/jpeg", scale = dpi / 72;
  if (doc.numPages === 1) { progress(1); return { blob: await blobOf(await renderPage(doc, 0, scale), type, 0.92), file: `${name}.${ext}` }; }
  const JSZip = (await import("jszip")).default, zip = new JSZip(), pad = String(doc.numPages).length;
  for (let i = 0; i < doc.numPages; i++) { progress(i + 1); zip.file(`${name}-${String(i + 1).padStart(pad, "0")}.${ext}`, await blobOf(await renderPage(doc, i, scale), type, 0.92)); }
  return { blob: await zip.generateAsync({ type: "blob" }), file: `${name}-${ext}.zip` };
}

// ── Other files to PDF ──
/** Draws HTML into a picture. Only fonts installed on this computer are used. */
async function htmlPicture(html: string, w: number, h: number, scale: number, bg = "#ffffff") {
  const wrap = document.createElement("div"); wrap.setAttribute("xmlns", "http://www.w3.org/1999/xhtml"); wrap.innerHTML = html;
  const xml = new XMLSerializer().serializeToString(wrap);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject width="100%" height="100%">${xml}</foreignObject></svg>`;
  const img = new Image(); img.decoding = "sync";
  await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error("draw")); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; });
  const c = document.createElement("canvas"); c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  const g = c.getContext("2d")!; g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height); g.scale(scale, scale); g.drawImage(img, 0, 0, w, h);
  return c;
}

async function picturesPdf(pages: { jpeg: Uint8Array; w: number; h: number }[]) {
  const d = await PDFDocument.create();
  for (const p of pages) { const im = await d.embedJpg(p.jpeg); d.addPage([p.w, p.h]).drawImage(im, { x: 0, y: 0, width: p.w, height: p.h }); }
  return d.save();
}
const jpegOf = async (c: HTMLCanvasElement) => new Uint8Array(await (await blobOf(c, "image/jpeg", 0.88)).arrayBuffer());

/** Cuts a long run of blocks into pages without splitting a block in half (unless one block is taller than a page). */
async function paginate(blocks: string[], pageW: number, pageH: number, margin: number, css: string, progress: (n: number, of: number) => void) {
  const innerW = pageW - margin * 2, innerH = pageH - margin * 2;
  const probe = document.createElement("div"); probe.style.cssText = `position:fixed;left:-20000px;top:0;width:${innerW}px;font:14px Calibri,Arial,'Noto Nastaliq Urdu',sans-serif;${css}`;
  probe.innerHTML = blocks.map((b) => `<div class="blk">${b}</div>`).join(""); document.body.appendChild(probe);
  const kids = Array.from(probe.children) as HTMLElement[];
  const marks = kids.map((k) => ({ top: k.offsetTop, bottom: k.offsetTop + k.offsetHeight }));
  probe.remove();
  const groups: number[][] = []; let start = 0, cur: number[] = [];
  marks.forEach((m, i) => { if (cur.length && m.bottom - start > innerH) { groups.push(cur); cur = []; start = m.top; } if (!cur.length) start = m.top; cur.push(i); });
  if (cur.length) groups.push(cur);
  if (!groups.length) groups.push([]);
  const out: { jpeg: Uint8Array; w: number; h: number }[] = [];
  for (let g = 0; g < groups.length; g++) {
    progress(g + 1, groups.length);
    const html = `<div style="width:${pageW}px;height:${pageH}px;box-sizing:border-box;padding:${margin}px;overflow:hidden;background:#fff;color:#111;font:14px Calibri,Arial,'Noto Nastaliq Urdu',sans-serif;${css}">${groups[g].map((i) => `<div>${blocks[i]}</div>`).join("")}</div>`;
    out.push({ jpeg: await jpegOf(await htmlPicture(html, pageW, pageH, 2)), w: pageW * 0.75, h: pageH * 0.75 });
  }
  return picturesPdf(out);
}

const WORD_CSS = "line-height:1.35;";
export async function wordToPdf(file: File, progress: (n: number, of: number) => void) {
  const m: any = await import("mammoth/mammoth.browser" as any); const mammoth = m.default ?? m;
  const { value } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  const dom = new DOMParser().parseFromString(value, "text/html"), blocks: string[] = [];
  Array.from(dom.body.children).forEach((el) => {
    if (el.tagName === "TABLE") (el as HTMLElement).setAttribute("style", "border-collapse:collapse;width:100%");
    el.querySelectorAll("td,th").forEach((c) => (c as HTMLElement).setAttribute("style", "border:1px solid #999;padding:4px"));
    el.querySelectorAll("p,h1,h2,h3,li").forEach((p) => { if (isRtl(p.textContent ?? "")) { (p as HTMLElement).setAttribute("dir", "rtl"); (p as HTMLElement).style.textAlign = "right"; } });
    blocks.push(new XMLSerializer().serializeToString(el).replace(/ xmlns="[^"]*"/g, ""));
  });
  return paginate(blocks.length ? blocks : ["<p></p>"], 794, 1123, 72, `${WORD_CSS}h1{font-size:26px;margin:.4em 0}h2{font-size:21px;margin:.4em 0}h3{font-size:17px}p{margin:0 0 .7em}img{max-width:100%}`, progress);
}

export async function excelToPdf(file: File, progress: (n: number, of: number) => void) {
  const ExcelJS: any = (await import("exceljs/dist/exceljs.min.js" as any)).default ?? (await import("exceljs/dist/exceljs.min.js" as any));
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await file.arrayBuffer());
  const blocks: string[] = [];
  wb.eachSheet((ws: any) => {
    const widths: number[] = []; for (let c = 1; c <= ws.columnCount; c++) widths.push(Math.max(40, Math.min(300, Math.round((ws.getColumn(c).width ?? 10) * 7.5))));
    const total = widths.reduce((a, b) => a + b, 0), fit = total > 960 ? 960 / total : 1;
    blocks.push(`<h3 style="margin:.2em 0 .5em;font-size:16px">${esc(ws.name)}</h3>`);
    ws.eachRow({ includeEmpty: true }, (row: any) => {
      const cells = widths.map((w, i) => {
        const cell = row.getCell(i + 1), fill = cell.fill?.fgColor?.argb ? `#${String(cell.fill.fgColor.argb).slice(-6)}` : "", f = cell.font ?? {}, text = String(cell.text ?? "");
        const right = typeof cell.value === "number" || cell.alignment?.horizontal === "right" || (isRtl(text) && !cell.alignment?.horizontal);
        return `<td dir="auto" style="width:${Math.round(w * fit)}px;border:1px solid #bbb;padding:2px 4px;height:20px;overflow:hidden;white-space:nowrap;text-overflow:clip;${f.bold ? "font-weight:bold;" : ""}${f.italic ? "font-style:italic;" : ""}${fill && fill !== "#000000" ? `background:${fill};` : ""}${f.color?.argb ? `color:#${String(f.color.argb).slice(-6)};` : ""}text-align:${right ? "right" : "left"}">${esc(text)}</td>`;
      }).join("");
      blocks.push(`<table style="border-collapse:collapse;table-layout:fixed;font-size:12px"><tr>${cells}</tr></table>`);
    });
  });
  return paginate(blocks.length ? blocks : ["<p></p>"], 1123, 794, 40, "", progress);
}

export async function slidesToPdf(file: File, progress: (n: number, of: number) => void) {
  const { importPptx, deckHtml } = await import("./slides-io.ts");
  const deck = await importPptx(file);
  const out: { jpeg: Uint8Array; w: number; h: number }[] = [];
  for (let i = 0; i < deck.slides.length; i++) {
    progress(i + 1, deck.slides.length);
    const html = deckHtml({ ...deck, slides: [deck.slides[i]] }).replace(/page-break-after:always;break-after:page/, "");
    out.push({ jpeg: await jpegOf(await htmlPicture(html, deck.w, deck.h, 1.5)), w: deck.w * 0.75, h: deck.h * 0.75 });
  }
  return picturesPdf(out);
}
