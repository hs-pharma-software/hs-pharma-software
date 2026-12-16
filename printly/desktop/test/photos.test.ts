import { test } from "node:test";
import assert from "node:assert/strict";
import { assign, cleanOwn, COLLAGES, COUNTS, crop, equalBoxes, gridBoxes, ownBoxes, SHEETS, shareBoxes, sizedBoxes } from "../tools/photos-model.ts";

const inside = (cells: { x: number; y: number; w: number; h: number }[], w: number, h: number) =>
  cells.every((c) => c.x >= 0 && c.y >= 0 && c.x + c.w <= w + 0.001 && c.y + c.h <= h + 0.001 && c.w > 0 && c.h > 0);
const overlap = (a: any, b: any) => a.x < b.x + b.w - 0.001 && b.x < a.x + a.w - 0.001 && a.y < b.y + b.h - 0.001 && b.y < a.y + a.h - 0.001;

test("equal boxes: exactly the number asked for, on every sheet, inside it and apart", () => {
  for (const sheet of SHEETS) for (const n of COUNTS) {
    if (sheet.w < 60 && n > 6) continue;
    const cells = equalBoxes(sheet.w, sheet.h, n);
    assert.equal(cells.length, n, `${sheet.id} x ${n}`);
    assert.ok(inside(cells, sheet.w, sheet.h), `${sheet.id} x ${n} inside`);
    for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) assert.ok(!overlap(cells[i], cells[j]), `${sheet.id} x ${n} overlap`);
  }
});

test("passport photos: 35 x 45 mm fit eight on a 4x6 sheet's worth of paper and keep their size", () => {
  const a4 = sizedBoxes(210, 297, 35, 45);
  assert.ok(a4.length >= 30 && a4.every((c) => c.w === 35 && c.h === 45) && inside(a4, 210, 297));
  const small = sizedBoxes(101.6, 152.4, 35, 45);
  assert.equal(small.length, 6);
  assert.equal(sizedBoxes(50, 70, 60, 80).length, 0, "a photo bigger than the sheet gives no boxes");
});

test("collages stay inside the sheet and apart", () => {
  for (const c of COLLAGES) {
    const cells = shareBoxes(148, 210, c.shares);
    assert.ok(inside(cells, 148, 210), c.id);
    for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) assert.ok(!overlap(cells[i], cells[j]), c.id);
  }
});

test("one picture on its own fills every box; more pictures go in order, by how many times", () => {
  assert.deepEqual(assign(4, [1], true), [[0, 0, 0, 0]]);
  assert.deepEqual(assign(4, [1, 4], false), [[0, 1, 1, 1], [1, null, null, null]]);
  assert.deepEqual(assign(8, [1, 4, 8, 10], false).length, 3, "23 prints on 8 boxes need three sheets");
  assert.deepEqual(assign(4, [1, 1], true), [[0, 1, 0, 1]], "empty boxes are filled by going round again");
  assert.deepEqual(assign(4, [1, 1], false), [[0, 1, null, null]]);
  assert.deepEqual(assign(4, [0, 0], true), []);
  assert.deepEqual(assign(0, [1], true), []);
});

test("a picture fills its box by trimming, or fits whole inside it", () => {
  const box = { x: 0, y: 0, w: 35, h: 45 };
  const fill = crop(4000, 3000, box, "fill");
  assert.ok(Math.abs(fill.sw / fill.sh - 35 / 45) < 1e-9 && fill.sx > 0 && fill.sy === 0);
  const fit = crop(4000, 3000, box, "fit");
  assert.equal(fit.dw, 35);
  assert.ok(fit.dh < 45 && fit.dy > 0 && fit.sw === 4000);
});

test("saved templates: good ones come back, odd ones are dropped, and they make boxes", () => {
  const kept = cleanOwn([
    { name: " Studio 6 ", kind: "grid", cols: 2, rows: 3, margin: 4, gap: 2 },
    { name: "Wallet", kind: "sized", w: 63.5, h: 88.9, margin: 3, gap: 1 },
    { name: "", kind: "grid", cols: 2, rows: 2, margin: 4, gap: 2 },
    { name: "Bad", kind: "grid", cols: 0, rows: 2, margin: 4, gap: 2 },
    { name: "Huge", kind: "sized", w: 9999, h: 10, margin: 4, gap: 2 },
    null,
  ]);
  assert.deepEqual(kept.map((t) => t.name), ["Studio 6", "Wallet"]);
  assert.equal(ownBoxes(kept[0], 148, 210).length, 6);
  assert.ok(ownBoxes(kept[1], 210, 297).length > 4);
  assert.deepEqual(cleanOwn("nonsense"), []);
  assert.equal(gridBoxes(100, 150, 2, 2, 3).length, 3);
});
