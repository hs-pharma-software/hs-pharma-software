/**
 * CNIC copies for a customer without the app: both sides at real size on an A4 sheet,
 * as the Android app lays them out. Pure layout and PDF writing; the screen is cnic.tsx.
 */
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";

/** A CNIC is the ID-1 card size. */
export const CARD_W_MM = 85.6;
export const CARD_H_MM = 53.98;
const MM = 72 / 25.4;
const GAP_MM = 6;
const MARGIN_MM = 12;
const TOP_MM = 10;

export interface CardSet {
  front: Uint8Array;
  back?: Uint8Array;
  copies: number;
}

/** Most card copies on one sheet: one side of the paper, or both. */
export const copyMax = (doubleSided: boolean) => (doubleSided ? 8 : 4);

/** The text across each card so the copy can't be used elsewhere. The built-in font has Latin letters only. */
export function purposeMark(purpose: string, date: Date) {
  const clean = purpose.replace(/[^\x20-\x7E]/g, "").trim().slice(0, 60);
  return clean ? `Only for ${clean} - ${date.getDate()}/${date.getMonth() + 1}/${date.getFullYear()}` : "";
}

export type Slot = { set: number; side: "front" | "back" };

/**
 * The pages, each a list of rows of cards. One side: a row per copy, front and back side by side.
 * Both sides: fronts on page 1 and their backs in the same places on page 2, two to a row.
 */
export function layout(sets: Pick<CardSet, "back" | "copies">[], doubleSided: boolean): Slot[][][] {
  const limit = copyMax(doubleSided);
  if (doubleSided) {
    const fronts: Slot[] = [];
    const backs: Slot[] = [];
    sets.forEach((s, set) => {
      for (let i = 0; i < Math.max(1, s.copies) && fronts.length < limit; i++) {
        fronts.push({ set, side: "front" });
        // A card with no back is copied again in its place.
        backs.push({ set, side: s.back ? "back" : "front" });
      }
    });
    return [fronts, backs].map((side) => {
      const rows: Slot[][] = [];
      for (let at = 0; at < side.length; at += 2) rows.push(side.slice(at, at + 2));
      return rows;
    });
  }
  const rows: Slot[][] = [];
  sets.forEach((s, set) => {
    for (let i = 0; i < Math.max(1, s.copies) && rows.length < limit; i++) rows.push([{ set, side: "front" }, ...(s.back ? [{ set, side: "back" as const }] : [])]);
  });
  return [rows];
}

const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50;

export async function cardSheetPdf(sets: CardSet[], { purpose = "", doubleSided = false, date = new Date() } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const mark = purposeMark(purpose, date);
  const images = await Promise.all(
    sets.map(async (s) => ({
      front: await (isPng(s.front) ? doc.embedPng(s.front) : doc.embedJpg(s.front)),
      back: s.back ? await (isPng(s.back) ? doc.embedPng(s.back) : doc.embedJpg(s.back)) : undefined,
    })),
  );
  const cw = CARD_W_MM * MM, ch = CARD_H_MM * MM, gap = GAP_MM * MM;
  const pageW = 595.28, pageH = 841.89;

  for (const rows of layout(sets, doubleSided)) {
    const page = doc.addPage([pageW, pageH]);
    let top = pageH - (MARGIN_MM + TOP_MM) * MM;
    for (const row of rows) {
      const width = row.length * cw + (row.length - 1) * gap;
      let x = (pageW - width) / 2;
      const y = top - ch;
      for (const slot of row) {
        const image = slot.side === "back" ? images[slot.set].back! : images[slot.set].front;
        page.drawImage(image, { x, y, width: cw, height: ch });
        if (mark) {
          const size = 9, angle = 0.45;
          const w = font.widthOfTextAtSize(mark, size) + 8, h = size + 4;
          // The box turns about its corner, so start where the turned box is centred on the card.
          const ox = x + cw / 2 - (Math.cos(angle) * (w / 2) - Math.sin(angle) * (h / 2));
          const oy = y + ch / 2 - (Math.sin(angle) * (w / 2) + Math.cos(angle) * (h / 2));
          page.drawRectangle({ x: ox, y: oy, width: w, height: h, rotate: degrees((angle * 180) / Math.PI), color: rgb(1, 1, 1), opacity: 0.6 });
          page.drawText(mark, { x: ox + Math.cos(angle) * 4 - Math.sin(angle) * 2, y: oy + Math.sin(angle) * 4 + Math.cos(angle) * 2, size, font, rotate: degrees((angle * 180) / Math.PI), color: rgb(0, 0, 0) });
        }
        x += cw + gap;
      }
      top -= ch + gap;
    }
  }
  return doc.save();
}

/** What the server is told the file is, so the shop's CNIC price applies. */
export const productTag = (totalCopies: number) => (totalCopies > 1 ? `cnic:${Math.min(8, totalCopies)}` : "cnic");
