import { test } from "node:test";
import assert from "node:assert/strict";
import { mmPt, plan } from "../src/ui/passport-model.ts";

test("35 × 45 mm photos on A4: five across, six down, centred, none overlapping the margin", () => {
  const p = plan(210, 297, 35, 45, 8);
  assert.equal(p.cols, 5);
  assert.equal(p.rows, 6);
  assert.equal(p.perSheet, 30);
  assert.equal(p.sheets, 1);
  for (const s of p.slots) { assert.ok(s.x >= 5 && s.y >= 5 && s.x + 35 <= 205 && s.y + 45 <= 292); }
  const left = p.slots[0].x, right = 210 - (p.slots[4].x + 35);
  assert.ok(Math.abs(left - right) < 0.01);
});

test("more copies than fit need more sheets", () => {
  assert.equal(plan(210, 297, 35, 45, 31).sheets, 2);
  assert.equal(plan(101.6, 152.4, 35, 45, 6).perSheet, 6);
  assert.equal(plan(101.6, 152.4, 35, 45, 7).sheets, 2);
});

test("a photo bigger than the sheet gives no layout", () => {
  assert.equal(plan(101.6, 152.4, 120, 160, 1).perSheet, 0);
});

test("millimetres to points", () => assert.ok(Math.abs(mmPt(25.4) - 72) < 1e-9));
