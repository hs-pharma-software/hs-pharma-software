// The Tools window's PDF jobs: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { degrees, PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import * as pdf from "../tools/pdf.ts";

async function pages(count: number) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < count; i++) doc.addPage([200 + i, 300]).drawText(`Page ${i + 1}`, { x: 20, y: 250, size: 14, font });
  return doc.save();
}
const widths = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPages().map((p) => p.getWidth());

test("page numbers are read the way people write them", () => {
  assert.deepEqual(pdf.ranges("1-3, 5", 6), [[0, 1, 2], [4]]);
  assert.throws(() => pdf.ranges("4", 3), /3 pages/);
  assert.throws(() => pdf.ranges("3-1", 3));
  assert.throws(() => pdf.ranges("two", 3));
  assert.throws(() => pdf.ranges("", 3));
});

test("merge, split and reorder keep the right pages", async () => {
  const three = await pages(3);
  assert.deepEqual(await widths(await pdf.merge([three, await pages(1)])), [200, 201, 202, 200]);
  const parts = await pdf.split(three, [[0, 1], [2]]);
  assert.deepEqual(await Promise.all(parts.map(widths)), [[200, 201], [202]]);
  const moved = await pdf.organize(three, [{ page: 2, turns: 1 }, { page: 0, turns: 0 }]);
  assert.deepEqual(await widths(moved), [202, 200]);
  assert.equal((await PDFDocument.load(moved)).getPage(0).getRotation().angle, 90);
  await assert.rejects(pdf.organize(three, []), /at least one/);
});

test("a file that isn't a PDF is refused plainly", async () => {
  await assert.rejects(pdf.open(new Uint8Array([1, 2, 3])), /isn't a PDF/);
});

test("watermark and page numbers work on turned pages too", async () => {
  const doc = await PDFDocument.load(await pages(2));
  doc.getPage(1).setRotation(degrees(90));
  const turned = await doc.save();
  const marked = await pdf.watermark(turned, { text: "COPY", opacity: 0.3, size: 60, diagonal: true });
  const numbered = await pdf.numberPages(marked, { place: "bottom-right", style: "n-of-total", start: 1 });
  assert.equal((await PDFDocument.load(numbered)).getPageCount(), 2);
  await assert.rejects(pdf.watermark(turned, { text: "نقل", opacity: 0.3, size: 60, diagonal: true }), /English/);
});

test("crop keeps the part the person boxed, however the page is turned", async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 300]);
  doc.addPage([200, 300]).setRotation(degrees(90));
  const cut = await PDFDocument.load(await pdf.crop(await doc.save(), { x: 0, y: 0, w: 0.5, h: 0.25 }));
  // The top-left quarter-height half of an upright page.
  assert.deepEqual(cut.getPage(0).getCropBox(), { x: 0, y: 225, width: 100, height: 75 });
  // Turned a quarter, what is seen at the top left is the page's bottom left.
  assert.deepEqual(cut.getPage(1).getCropBox(), { x: 0, y: 0, width: 50, height: 150 });
});

test("blank lines, labels and tick boxes become fillable fields", async () => {
  const words = [
    { text: "Name:", x: 0.1, y: 0.1, w: 0.1, h: 0.02 },
    { text: "Signed ________", x: 0.1, y: 0.2, w: 0.3, h: 0.02 },
    { text: "☐ Yes", x: 0.1, y: 0.3, w: 0.1, h: 0.02 },
  ];
  const found = pdf.blanksInText(words, 0);
  assert.deepEqual(found.map((f) => f.type), ["text", "text", "check"]);
  const filled = await pdf.makeFillable(await pages(1), found);
  const form = await pdf.readForm(filled);
  assert.deepEqual(form.map((f) => f.type), ["text", "text", "check"]);

  const answers = { [form[0].name]: "Ayesha Khan", [form[2].name]: "yes" };
  const saved = await pdf.readForm(await pdf.fillForm(filled, answers, false));
  assert.equal(saved[0].value, "Ayesha Khan");
  assert.equal(saved[2].value, "yes");
  assert.deepEqual(await pdf.readForm(await pdf.fillForm(filled, answers, true)), []);
});

test("a ruled line in a scan is found, a solid block is not", () => {
  const [width, height] = [400, 500];
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const ink = (x: number, y: number) => data.set([0, 0, 0], (y * width + x) * 4);
  for (let x = 100; x < 300; x++) ink(x, 200);
  for (let y = 350; y < 400; y++) for (let x = 100; x < 300; x++) ink(x, y);
  const found = pdf.blanksInPicture({ data, width, height }, 0);
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].y + found[0].h - 0.4) < 0.01);
});

test("a scan becomes a page, a signature goes on it", async () => {
  // A 1×1 PNG.
  const png = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  const sheet = await pdf.fromPictures([{ bytes: png }, { bytes: png, size: [100, 120] }]);
  assert.deepEqual(await widths(sheet), [595.28, 100]);
  const signed = await pdf.sign(sheet, png, { x: 0.5, y: 0.8, w: 0.3, h: 0.1 }, [0, 1]);
  assert.ok(signed.length > sheet.length);
});

test("the Word file is a zip holding the words", () => {
  const docx = pdf.toWord([["Hello <world> & more"], ["Second page"]]);
  const text = Buffer.from(docx).toString("utf8");
  assert.equal(text.slice(0, 2), "PK");
  assert.match(text, /Hello &lt;world&gt; &amp; more/);
  assert.match(text, /w:br w:type="page"/);
});
