/** The PrintLey logo at the bottom of every printed page, for customers who are not premium. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { degrees, PDFDocument, rgb } from "pdf-lib";
import type { Db } from "./db.ts";

/** Bigger files are printed as they are: stamping needs the whole file in memory. */
export const STAMP_MOST_BYTES = 30 * 1024 * 1024;

let logo: Promise<Uint8Array | null> | undefined;
const loadLogo = () => (logo ??= readFile(join(process.cwd(), "public", "brand", "wordmark.png")).then((b) => new Uint8Array(b), () => null));

/** True unless the order was placed by a customer the Super Admin marked premium. */
export async function logoWanted(db: Db, orderId: string) {
  const [row] = await db.query("SELECT c.premium_at FROM orders o LEFT JOIN customers c ON c.id=o.customer_id WHERE o.id=$1", [orderId]);
  return !row?.premium_at;
}

/**
 * The pages with a small logo, centred at the foot of each, on a soft white strip so it reads on any page.
 * Never stops a print: if anything goes wrong the file is returned as it came.
 */
export async function stampLogo(source: Uint8Array): Promise<Uint8Array> {
  try {
    if (source.length > STAMP_MOST_BYTES) return source;
    const png = await loadLogo();
    if (!png) return source;
    const doc = await PDFDocument.load(source, { updateMetadata: false });
    // The phone app lays out its own sheets, scans and picture PDFs with the logo already on them (made with dart_pdf).
    if (/dart_pdf/i.test(doc.getProducer() ?? "")) return source;
    const mark = await doc.embedPng(png);
    for (const page of doc.getPages()) {
      const box = page.getCropBox();
      const turn = ((page.getRotation().angle % 360) + 360) % 360;
      const sideways = turn % 180 !== 0;
      // Size and place it as the page is seen (u across from the left, v up from the bottom), then map that back onto the page.
      const shownW = sideways ? box.height : box.width, shownH = sideways ? box.width : box.height;
      const width = Math.min(shownW * 0.5, Math.max(40, shownW * 0.2));
      const height = (width * mark.height) / mark.width;
      const pad = width * 0.08;
      const margin = Math.max(4, shownH * 0.012);
      const u0 = (shownW - width) / 2, v0 = margin + pad;
      const at = (u: number, v: number): [number, number] =>
        turn === 90 ? [box.x + box.width - v, box.y + u] : turn === 180 ? [box.x + box.width - u, box.y + box.height - v] : turn === 270 ? [box.x + v, box.y + box.height - u] : [box.x + u, box.y + v];
      const rotate = degrees(turn);
      const [rx, ry] = at(u0 - pad, v0 - pad / 2);
      page.drawRectangle({ x: rx, y: ry, width: width + pad * 2, height: height + pad, color: rgb(1, 1, 1), opacity: 0.85, rotate });
      const [ix, iy] = at(u0, v0);
      page.drawImage(mark, { x: ix, y: iy, width, height, rotate });
    }
    return await doc.save();
  } catch {
    return source;
  }
}
