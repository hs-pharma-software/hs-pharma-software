/** Photo prints: sheets, boxes (templates) and which picture goes in which box. All lengths in millimetres. No screen in here. */

export interface Sheet { id: string; label: string; w: number; h: number }
/** Every paper from a small print up to A4. The first group are the photo papers the printer settings know by name. */
export const SHEETS: Sheet[] = [
  { id: "2x3", label: "2 × 3 in (51 × 76 mm)", w: 50.8, h: 76.2 },
  { id: "3.5x5", label: "3.5 × 5 in (89 × 127 mm)", w: 88.9, h: 127 },
  { id: "4x6", label: "4 × 6 in (102 × 152 mm)", w: 101.6, h: 152.4 },
  { id: "5x7", label: "5 × 7 in (127 × 178 mm)", w: 127, h: 177.8 },
  { id: "6x8", label: "6 × 8 in (152 × 203 mm)", w: 152.4, h: 203.2 },
  { id: "8x10", label: "8 × 10 in (203 × 254 mm)", w: 203.2, h: 254 },
  { id: "A6", label: "A6 (105 × 148 mm)", w: 105, h: 148 },
  { id: "A5", label: "A5 (148 × 210 mm)", w: 148, h: 210 },
  { id: "A4", label: "A4 (210 × 297 mm)", w: 210, h: 297 },
  { id: "custom", label: "Custom size…", w: 100, h: 150 },
];

export interface Cell { x: number; y: number; w: number; h: number }

export const MARGIN = 4;
export const GAP = 2;

/** Equal boxes, [count] of them, the columns and rows that make the boxes most like a photo. */
export function equalBoxes(sheetW: number, sheetH: number, count: number, margin = MARGIN, gap = GAP): Cell[] {
  const usableW = sheetW - margin * 2, usableH = sheetH - margin * 2;
  let best: { cols: number; rows: number; score: number } | null = null;
  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const w = (usableW - gap * (cols - 1)) / cols, h = (usableH - gap * (rows - 1)) / rows;
    if (w <= 4 || h <= 4) continue;
    const score = (cols * rows - count) * 100 + Math.abs(Math.log(w / h / 0.75));
    if (!best || score < best.score) best = { cols, rows, score };
  }
  const { cols, rows } = best ?? { cols: 1, rows: count };
  return gridBoxes(sheetW, sheetH, cols, rows, count, margin, gap);
}

/** Columns × rows of equal boxes, the first [count] of them, filling the usable part of the sheet. */
export function gridBoxes(sheetW: number, sheetH: number, cols: number, rows: number, count = cols * rows, margin = MARGIN, gap = GAP): Cell[] {
  const w = (sheetW - margin * 2 - gap * (cols - 1)) / cols, h = (sheetH - margin * 2 - gap * (rows - 1)) / rows;
  const cells: Cell[] = [];
  for (let i = 0; i < Math.min(count, cols * rows); i++) cells.push({ x: margin + (i % cols) * (w + gap), y: margin + Math.floor(i / cols) * (h + gap), w, h });
  return cells;
}

/** As many boxes of one exact size as fit, the block centred. */
export function sizedBoxes(sheetW: number, sheetH: number, w: number, h: number, margin = MARGIN, gap = GAP): Cell[] {
  const cols = Math.max(0, Math.floor((sheetW - margin * 2 + gap) / (w + gap))), rows = Math.max(0, Math.floor((sheetH - margin * 2 + gap) / (h + gap)));
  if (!cols || !rows) return [];
  const x0 = (sheetW - (cols * w + (cols - 1) * gap)) / 2, y0 = (sheetH - (rows * h + (rows - 1) * gap)) / 2;
  const cells: Cell[] = [];
  for (let i = 0; i < cols * rows; i++) cells.push({ x: x0 + (i % cols) * (w + gap), y: y0 + Math.floor(i / cols) * (h + gap), w, h });
  return cells;
}

/** Boxes given as shares of the usable sheet: [x, y, width, height]. */
export function shareBoxes(sheetW: number, sheetH: number, shares: [number, number, number, number][], margin = MARGIN, gap = GAP): Cell[] {
  const uw = sheetW - margin * 2, uh = sheetH - margin * 2;
  return shares.map(([x, y, w, h]) => ({ x: margin + x * uw + gap / 2, y: margin + y * uh + gap / 2, w: w * uw - gap, h: h * uh - gap }));
}

export const COLLAGES: { id: string; label: string; shares: [number, number, number, number][] }[] = [
  { id: "two-side", label: "Two side by side", shares: [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]] },
  { id: "two-stack", label: "Two one above the other", shares: [[0, 0, 1, 0.5], [0, 0.5, 1, 0.5]] },
  { id: "big-two", label: "One big and two small", shares: [[0, 0, 1, 0.6], [0, 0.6, 0.5, 0.4], [0.5, 0.6, 0.5, 0.4]] },
  { id: "big-three", label: "One big and three small", shares: [[0, 0, 1, 0.64], [0, 0.64, 1 / 3, 0.36], [1 / 3, 0.64, 1 / 3, 0.36], [2 / 3, 0.64, 1 / 3, 0.36]] },
  { id: "strip-three", label: "Three in a strip", shares: [[0, 0, 1, 1 / 3], [0, 1 / 3, 1, 1 / 3], [0, 2 / 3, 1, 1 / 3]] },
  { id: "left-big", label: "One tall and three small", shares: [[0, 0, 0.6, 1], [0.6, 0, 0.4, 1 / 3], [0.6, 1 / 3, 0.4, 1 / 3], [0.6, 2 / 3, 0.4, 1 / 3]] },
  { id: "six-mix", label: "Two big and four small", shares: [[0, 0, 0.5, 0.4], [0.5, 0, 0.5, 0.4], [0, 0.4, 0.25, 0.6], [0.25, 0.4, 0.25, 0.6], [0.5, 0.4, 0.25, 0.6], [0.75, 0.4, 0.25, 0.6]] },
];

/** The sizes of one photo that people ask for. */
export const PHOTO_SIZES: { id: string; label: string; w: number; h: number }[] = [
  { id: "passport", label: "Passport / ID card (35 × 45 mm)", w: 35, h: 45 },
  { id: "stamp", label: "Small ID (25 × 30 mm)", w: 25, h: 30 },
  { id: "us", label: "Square 2 × 2 in (51 × 51 mm)", w: 50.8, h: 50.8 },
  { id: "visa", label: "Visa (40 × 60 mm)", w: 40, h: 60 },
  { id: "wallet", label: "Wallet (2.5 × 3.5 in)", w: 63.5, h: 88.9 },
  { id: "p3x5", label: "3.5 × 5 in", w: 88.9, h: 127 },
  { id: "p4x6", label: "4 × 6 in", w: 101.6, h: 152.4 },
];

export const COUNTS = [1, 2, 4, 6, 8, 9, 12, 16, 20, 25];

/** A template a person made and keeps. */
export type OwnTemplate =
  | { name: string; kind: "grid"; cols: number; rows: number; margin: number; gap: number }
  | { name: string; kind: "sized"; w: number; h: number; margin: number; gap: number };

export const ownBoxes = (t: OwnTemplate, sheetW: number, sheetH: number): Cell[] =>
  t.kind === "grid" ? gridBoxes(sheetW, sheetH, t.cols, t.rows, t.cols * t.rows, t.margin, t.gap) : sizedBoxes(sheetW, sheetH, t.w, t.h, t.margin, t.gap);

/** Checks what came back from storage; anything odd is dropped. */
export function cleanOwn(raw: unknown): OwnTemplate[] {
  if (!Array.isArray(raw)) return [];
  const num = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  const out: OwnTemplate[] = [];
  for (const t of raw as any[]) {
    if (!t || typeof t.name !== "string" || !t.name.trim() || !num(t.margin, 0, 30) || !num(t.gap, 0, 30)) continue;
    const name = t.name.trim().slice(0, 40);
    if (t.kind === "grid" && num(t.cols, 1, 12) && num(t.rows, 1, 12)) out.push({ name, kind: "grid", cols: Math.floor(t.cols), rows: Math.floor(t.rows), margin: t.margin, gap: t.gap });
    else if (t.kind === "sized" && num(t.w, 10, 300) && num(t.h, 10, 400)) out.push({ name, kind: "sized", w: t.w, h: t.h, margin: t.margin, gap: t.gap });
  }
  return out;
}

/**
 * Which picture goes in each box, sheet by sheet. [times] is how many times each picture is wanted.
 * One picture on its own fills every box; with [repeat] on, boxes left empty are filled by going round the pictures again.
 * null is an empty box.
 */
export function assign(boxes: number, times: number[], repeat: boolean): (number | null)[][] {
  if (boxes < 1 || !times.length) return [];
  const list: number[] = [];
  times.forEach((n, picture) => { for (let i = 0; i < Math.max(0, Math.floor(n)); i++) list.push(picture); });
  if (!list.length) return [];
  const sheets: (number | null)[][] = [];
  for (let at = 0; at < list.length; at += boxes) {
    const sheet: (number | null)[] = list.slice(at, at + boxes);
    for (let i = sheet.length; i < boxes; i++) sheet.push(repeat ? list[(at + i) % list.length] : null);
    sheets.push(sheet);
  }
  return sheets;
}

/** What shows of a picture in a box: the part of the picture, as shares, that fills the box ("fill") or the whole picture inside it ("fit"). */
export function crop(picW: number, picH: number, box: Cell, mode: "fill" | "fit"): { sx: number; sy: number; sw: number; sh: number; dx: number; dy: number; dw: number; dh: number } {
  const boxRatio = box.w / box.h, picRatio = picW / picH;
  if (mode === "fill") {
    const sw = picRatio > boxRatio ? picH * boxRatio : picW, sh = picRatio > boxRatio ? picH : picW / boxRatio;
    return { sx: (picW - sw) / 2, sy: (picH - sh) / 2, sw, sh, dx: 0, dy: 0, dw: box.w, dh: box.h };
  }
  const dw = picRatio > boxRatio ? box.w : box.h * picRatio, dh = picRatio > boxRatio ? box.w / picRatio : box.h;
  return { sx: 0, sy: 0, sw: picW, sh: picH, dx: (box.w - dw) / 2, dy: (box.h - dh) / 2, dw, dh };
}
