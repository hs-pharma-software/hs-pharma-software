import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { cardSheetPdf, layout, productTag, purposeMark } from "../src/ui/cnic-model.ts";

// A 1×1 PNG.
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));

test("one side: a row per copy, front and back side by side, at most four rows", () => {
  const pages = layout([{ back: PNG, copies: 3 }, { back: undefined, copies: 3 }], false);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].length, 4);
  assert.deepEqual(pages[0][0].map((s) => s.side), ["front", "back"]);
  assert.deepEqual(pages[0][3].map((s) => s.set), [1], "a card with no back is a single");
});

test("both sides: fronts on page 1, their backs in the same places on page 2", () => {
  const pages = layout([{ back: PNG, copies: 3 }, { back: PNG, copies: 2 }], true);
  assert.equal(pages.length, 2);
  assert.deepEqual(pages[0].map((r) => r.length), [2, 2, 1]);
  assert.deepEqual(pages[0].flat().map((s) => s.set), pages[1].flat().map((s) => s.set));
  assert.ok(pages[1].flat().every((s) => s.side === "back"));
  assert.equal(layout([{ back: PNG, copies: 20 }], true)[0].flat().length, 8, "no more than eight");
});

test("the sheet is a real PDF with the right page count, and the tag matches the copies", async () => {
  const one = await PDFDocument.load(await cardSheetPdf([{ front: PNG, back: PNG, copies: 2 }], { purpose: "Bank account", date: new Date(2026, 11, 16) }));
  assert.equal(one.getPageCount(), 1);
  const two = await PDFDocument.load(await cardSheetPdf([{ front: PNG, back: PNG, copies: 2 }], { doubleSided: true }));
  assert.equal(two.getPageCount(), 2);
  assert.equal(productTag(1), "cnic");
  assert.equal(productTag(3), "cnic:3");
  assert.equal(purposeMark("بینک Bank", new Date(2026, 11, 16)), "Only for Bank - 16/12/2026");
  assert.equal(purposeMark("", new Date()), "");
});
