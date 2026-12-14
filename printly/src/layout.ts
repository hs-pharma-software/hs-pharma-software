/** Paper sizes and where a page sits on them. The shop's on-screen preview, the
 * server that builds the print file and the shop computer all use these. */

export const PHOTO_SIZES = [
  { id: "3.5x5", label: "3.5 × 5 in", mm: [88.9, 127] },
  { id: "4x6", label: "4 × 6 in", mm: [101.6, 152.4] },
  { id: "5x7", label: "5 × 7 in", mm: [127, 177.8] },
  { id: "6x8", label: "6 × 8 in", mm: [152.4, 203.2] },
  { id: "8x10", label: "8 × 10 in", mm: [203.2, 254] },
  { id: "A4", label: "A4", mm: [210, 297] },
] as const;

export type PhotoSize = (typeof PHOTO_SIZES)[number]["id"];

const PAPER_MM: Record<string, readonly [number, number]> = { A4: [210, 297], A3: [297, 420], A5: [148, 210], Letter: [215.9, 279.4], Legal: [215.9, 355.6] };

/** The sheet in the printer, upright, in millimetres. */
export function paperMm(o: { paper: string; photoSize?: string }): readonly [number, number] {
  return PHOTO_SIZES.find((s) => s.id === o.photoSize)?.mm ?? PAPER_MM[o.paper] ?? PAPER_MM.A4;
}

export interface Layout {
  /** Quarter turns clockwise. Left out: a wide page is turned to suit the upright sheet. */
  rotate?: 0 | 90 | 180 | 270;
  /** "fit" shows the whole page; "fill" covers the paper and trims what hangs over. */
  mode: "fit" | "fill";
  zoom: number;
  /** How far the page is moved off centre, as a share of the paper's width and height. */
  x: number;
  y: number;
}

export const DEFAULT_LAYOUT: Layout = { mode: "fit", zoom: 1, x: 0, y: 0 };
export const ZOOM = { min: 0.2, max: 4 };

const between = (v: unknown, min: number, max: number, or: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or);

/** A layout sent by a browser, kept within sensible limits; nothing for anything else. */
export function readLayout(raw: any): Layout | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const rotate = [0, 90, 180, 270].includes(raw.rotate) ? (raw.rotate as Layout["rotate"]) : undefined;
  return {
    ...(rotate === undefined ? {} : { rotate }),
    mode: raw.mode === "fill" ? "fill" : "fit",
    zoom: between(raw.zoom, ZOOM.min, ZOOM.max, 1),
    x: between(raw.x, -1, 1, 0),
    y: between(raw.y, -1, 1, 0),
  };
}

/** The turn applied to a page that is shown this wide and tall. */
export const turnFor = (width: number, height: number, layout: Layout) => layout.rotate ?? (width > height ? 90 : 0);

/**
 * Where a page lands on the paper, measured from the paper's top left.
 * `width` and `height` are the page's after it has been turned.
 */
export function place(paperWidth: number, paperHeight: number, width: number, height: number, layout: Layout) {
  const across = paperWidth / width, down = paperHeight / height;
  const scale = (layout.mode === "fill" ? Math.max(across, down) : Math.min(across, down)) * layout.zoom;
  const w = width * scale, h = height * scale;
  return { scale, width: w, height: h, left: (paperWidth - w) / 2 + layout.x * paperWidth, top: (paperHeight - h) / 2 + layout.y * paperHeight };
}
