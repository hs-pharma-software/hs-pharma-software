/** Passport photo sheets: how many photos fit on a sheet, and exactly where each one goes. All lengths in millimetres. */
export const PRESETS: { id: string; label: string; w: number; h: number }[] = [
  { id: "pk", label: "Passport / CNIC (35 × 45 mm)", w: 35, h: 45 },
  { id: "us", label: "Square (2 × 2 in, 51 × 51 mm)", w: 51, h: 51 },
  { id: "visa", label: "Visa (40 × 60 mm)", w: 40, h: 60 },
  { id: "small", label: "Small (25 × 35 mm)", w: 25, h: 35 },
  { id: "custom", label: "Custom size", w: 35, h: 45 },
];
export const SHEETS: { id: string; label: string; w: number; h: number; photoSize?: string }[] = [
  { id: "A4", label: "A4 sheet (210 × 297 mm)", w: 210, h: 297 },
  { id: "4x6", label: "4 × 6 in photo paper (102 × 152 mm)", w: 101.6, h: 152.4, photoSize: "4x6" },
];
const MARGIN = 5;
const GAP = 2;

export interface Slot { x: number; y: number }
export interface Plan { cols: number; rows: number; perSheet: number; slots: Slot[]; sheets: number }

/** Photos are laid out left to right, top to bottom, the block centred on the sheet. A photo that is wider than the sheet's usable width is turned. */
export function plan(sheetW: number, sheetH: number, w: number, h: number, copies: number): Plan {
  const usableW = sheetW - MARGIN * 2, usableH = sheetH - MARGIN * 2;
  const cols = Math.max(0, Math.floor((usableW + GAP) / (w + GAP))), rows = Math.max(0, Math.floor((usableH + GAP) / (h + GAP)));
  const perSheet = cols * rows;
  if (!perSheet) return { cols, rows, perSheet: 0, slots: [], sheets: 0 };
  const sheets = Math.ceil(Math.max(1, copies) / perSheet);
  const onFirst = Math.min(copies, perSheet);
  const blockW = cols * w + (cols - 1) * GAP, blockH = rows * h + (rows - 1) * GAP;
  const x0 = (sheetW - blockW) / 2, y0 = (sheetH - blockH) / 2;
  const slots: Slot[] = [];
  for (let i = 0; i < perSheet; i++) slots.push({ x: x0 + (i % cols) * (w + GAP), y: y0 + Math.floor(i / cols) * (h + GAP) });
  void onFirst;
  return { cols, rows, perSheet, slots, sheets };
}

export const mmPt = (mm: number) => (mm * 72) / 25.4;
