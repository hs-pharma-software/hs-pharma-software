import assert from "node:assert/strict";
import { test } from "node:test";
import { blankPage, isPhotoPaper, needsPicture, sheetOf, windowOf } from "../tools/studio-model.ts";

const page = (w: number, h: number) => blankPage(w, h);

test("the kept part of a turned, cropped page", () => {
  const p = page(600, 800);
  assert.deepEqual(windowOf(p), { x: 0, y: 0, w: 600, h: 800 });
  p.turns = 1;
  assert.deepEqual(windowOf(p), { x: 0, y: 0, w: 800, h: 600 });
  p.crop = { x: 0.5, y: 0.25, w: 0.5, h: 0.5 };
  assert.deepEqual(windowOf(p), { x: 400, y: 150, w: 400, h: 300 });
});

test("a page on A4 keeps its shape and is centred", () => {
  const sheet = sheetOf("A4", page(300, 300))!;
  assert.equal(sheet.turn, 0);
  assert.ok(Math.abs(sheet.width - 595.28) < 0.1 && Math.abs(sheet.height - 841.89) < 0.1);
  assert.ok(Math.abs(sheet.rect.width - sheet.width) < 0.01);
  assert.ok(Math.abs(sheet.rect.left) < 0.01);
  assert.ok(Math.abs(sheet.rect.top - (sheet.height - sheet.rect.height) / 2) < 0.01);
});

test("a wide page goes on wide ordinary paper, but is turned on photo paper, which is set upright on the printer", () => {
  const wide = page(800, 500);
  const a4 = sheetOf("A4", wide)!;
  assert.ok(a4.width > a4.height && a4.turn === 0);
  const photo = sheetOf("4x6", wide)!;
  assert.ok(photo.width < photo.height && photo.turn === 1);
  assert.ok(Math.abs(photo.rect.height - photo.height) < 0.01 || Math.abs(photo.rect.width - photo.width) < 0.01);
});

test("fill covers the whole sheet", () => {
  const p = page(800, 500);
  p.layout = { mode: "fill", zoom: 1, x: 0, y: 0 };
  const s = sheetOf("4x6", p)!;
  assert.ok(s.rect.width >= s.width - 0.01 && s.rect.height >= s.height - 0.01);
});

test("only changes that need a picture make one", () => {
  const p = page(600, 800);
  assert.equal(needsPicture(p), false);
  p.turns = 1;
  p.crop = { x: 0, y: 0, w: 0.5, h: 0.5 };
  assert.equal(needsPicture(p), false);
  p.filter = "bw";
  assert.equal(needsPicture(p), true);
  assert.equal(needsPicture({ ...page(1, 1), texts: [{} as never] }), true);
});

test("photo sizes are told from paper", () => {
  assert.equal(isPhotoPaper("4x6"), true);
  assert.equal(isPhotoPaper("A4"), false);
  assert.equal(isPhotoPaper("same"), false);
});

// ── The finished PDF (pages kept sharp; pictures need a browser and are checked on screen) ──

import { degrees, PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import { buildPdf } from "../tools/studio-model.ts";
import type { Project } from "../tools/studio-model.ts";

async function source() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([600, 800]).drawText("one", { x: 50, y: 700, size: 30, font });
  doc.addPage([400, 300]).drawText("two", { x: 50, y: 100, size: 30, font });
  const spun = doc.addPage([400, 300]);
  spun.setRotation(degrees(90));
  return doc.save();
}
const project = async (paper = "same"): Promise<Project> => {
  const bytes = await source();
  return { sources: [{ kind: "pdf", name: "t.pdf", doc: null as never, bytes }], paper, pages: [blankPage(600, 800), blankPage(400, 300), blankPage(300, 400)].map((p, i) => ({ ...p, src: 0, index: i })) };
};
const shape = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight()), p.getRotation().angle]);

test("pages kept as they are keep their size and turn", async () => {
  const p = await project();
  assert.deepEqual(await shape(await buildPdf(p)), [[600, 800, 0], [400, 300, 0], [400, 300, 90]]);
  p.pages[0].turns = 1;
  p.pages[1].turns = 3;
  assert.deepEqual(await shape(await buildPdf(p)), [[600, 800, 90], [400, 300, 270], [400, 300, 90]]);
});

test("a crop cuts the page to the part kept", async () => {
  const p = await project();
  p.pages[0].crop = { x: 0.25, y: 0.5, w: 0.5, h: 0.25 };
  const out = await PDFDocument.load(await buildPdf(p));
  const box = out.getPage(0).getCropBox();
  assert.deepEqual([box.x, box.y, box.width, box.height].map(Math.round), [150, 200, 300, 200]);
  // Turned right first: the kept part is found on the page as it is stored.
  const q = await project();
  q.pages[0].turns = 1;
  q.pages[0].crop = { x: 0, y: 0, w: 0.5, h: 1 };
  const turned = (await PDFDocument.load(await buildPdf(q))).getPage(0).getCropBox();
  assert.deepEqual([turned.x, turned.y, turned.width, turned.height].map(Math.round), [0, 0, 600, 400]);
});

test("pages on a chosen paper are all that paper's size, the wide ones turned on photo paper", async () => {
  const a4 = await shape(await buildPdf(await project("A4")));
  assert.deepEqual(a4.map((s) => [s[0], s[1]]), [[595, 842], [842, 595], [595, 842]]);
  const photo = await shape(await buildPdf(await project("4x6")));
  assert.deepEqual(photo.map((s) => [s[0], s[1]]), [[288, 432], [288, 432], [288, 432]]);
});
