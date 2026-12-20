import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { degrees } from "pdf-lib";
import { stampLogo } from "../src/server/brand.ts";

async function sample(rotate = 0, producer?: string) {
  const doc = await PDFDocument.create();
  doc.addPage([400, 600]).setRotation(degrees(rotate));
  if (producer) doc.setProducer(producer);
  return doc.save({ useObjectStreams: false });
}

test("a plain PDF gets the logo on each page", async () => {
  const before = await sample();
  const after = await stampLogo(before);
  assert.ok(after.length > before.length + 1000);
  const doc = await PDFDocument.load(after);
  assert.equal(doc.getPageCount(), 1);
});

test("every turn of the page is stamped without error", async () => {
  for (const turn of [90, 180, 270]) {
    const before = await sample(turn);
    const after = await stampLogo(before);
    assert.ok(after.length > before.length + 1000, `turn ${turn}`);
  }
});

test("a PDF made by the phone app is left as it is", async () => {
  const before = await sample(0, "dart_pdf (https://github.com/DavBfr/dart_pdf)");
  assert.equal(await stampLogo(before), before);
});

test("a damaged file is returned unchanged", async () => {
  const junk = new TextEncoder().encode("%PDF-1.4 not really");
  assert.equal(await stampLogo(junk), junk);
});
