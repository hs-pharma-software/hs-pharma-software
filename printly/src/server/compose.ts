/** Builds the file that is printed when the shop has chosen a photo size or moved
 * the page on screen: each page is redrawn on a sheet of exactly that paper. */
import { degrees, PDFDocument } from "pdf-lib";
import { DEFAULT_LAYOUT, paperMm, place, turnFor } from "../layout.ts";
import type { PrintOptions } from "./pricing.ts";

const PT_PER_MM = 72 / 25.4;

/** A picture as a page of exactly its own shape, with no margin. */
export async function pictureAsPage(bytes: Uint8Array, kind: "jpg" | "png") {
  const doc = await PDFDocument.create();
  const image = kind === "jpg" ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
  doc.addPage([image.width, image.height]).drawImage(image, { x: 0, y: 0, width: image.width, height: image.height });
  return doc.save();
}

export const needsCompose = (o: Pick<PrintOptions, "layout" | "photoSize">) => !!o.layout || !!o.photoSize;

export async function compose(source: Uint8Array, options: Pick<PrintOptions, "paper" | "photoSize" | "layout">) {
  const layout = options.layout ?? DEFAULT_LAYOUT;
  const [paperWidth, paperHeight] = paperMm(options).map((mm) => mm * PT_PER_MM);
  const from = await PDFDocument.load(source, { updateMetadata: false });
  const out = await PDFDocument.create();
  for (const original of from.getPages()) {
    const box = original.getCropBox();
    const page = out.addPage([paperWidth, paperHeight]);
    // A page with nothing on it can't be embedded; it stays a blank sheet.
    if (!original.node.Contents()) continue;
    const embedded = await out.embedPage(original, { left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height });
    const own = ((original.getRotation().angle % 360) + 360) % 360;
    const sideways = (turn: number) => turn % 180 !== 0;
    const shown: [number, number] = sideways(own) ? [box.height, box.width] : [box.width, box.height];
    const turn = (own + turnFor(...shown, layout)) % 360;
    const [width, height] = sideways(turn) ? [box.height, box.width] : [box.width, box.height];
    const at = place(paperWidth, paperHeight, width, height, layout);
    // PDF measures from the bottom left and turns anticlockwise about the page's corner.
    const bottom = paperHeight - at.top - at.height;
    const x = turn === 180 || turn === 270 ? at.left + at.width : at.left;
    const y = turn === 90 || turn === 180 ? bottom + at.height : bottom;
    page.drawPage(embedded, { x, y, xScale: at.scale, yScale: at.scale, rotate: degrees((360 - turn) % 360) });
  }
  return out.save();
}
