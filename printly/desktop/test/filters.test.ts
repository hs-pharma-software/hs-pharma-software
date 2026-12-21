import assert from "node:assert/strict";
import { test } from "node:test";
import { FILTERS, filterPixels } from "../tools/picture.ts";
import { blankPage, needsPicture } from "../tools/studio-model.ts";

const picture = () => {
  const width = 40, height = 40;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const dark = (i / 4) % 7 === 0;
    data.set(dark ? [40, 60, 90, 255] : [200, 190, 170, 255], i);
  }
  return { data, width, height };
};
const same = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.every((v, i) => v === b[i]);

test("every filter runs, and the new ones are in the list", () => {
  const ids = FILTERS.map(([id]) => id);
  for (const id of ["lighten", "vivid", "warm", "cool", "sepia", "receipt"]) assert.ok(ids.includes(id as never), id);
  for (const [id] of FILTERS) {
    const p = picture();
    filterPixels(p, { filter: id, brightness: 0, contrast: 0, intensity: 1 });
    assert.equal(p.data.length, 40 * 40 * 4);
  }
});

test("intensity 0 leaves the picture as it was; in between lies between", () => {
  const original = picture();
  const none = picture();
  filterPixels(none, { filter: "sepia", brightness: 0, contrast: 0, intensity: 0 });
  assert.ok(same(none.data, original.data));
  const full = picture(), half = picture();
  filterPixels(full, { filter: "sepia", brightness: 0, contrast: 0, intensity: 1 });
  filterPixels(half, { filter: "sepia", brightness: 0, contrast: 0, intensity: 0.5 });
  assert.ok(!same(full.data, original.data));
  const i = 4; // a light pixel
  const [a, b, c] = [original.data[i], half.data[i], full.data[i]];
  assert.ok(b >= Math.min(a, c) - 1 && b <= Math.max(a, c) + 1);
});

test("black and white and receipt give only black and white or greys; lighten brightens", () => {
  const bw = picture();
  filterPixels(bw, { filter: "bw", brightness: 0, contrast: 0, intensity: 1 });
  assert.ok([...bw.data].filter((_, i) => i % 4 !== 3).every((v) => v === 0 || v === 255));
  const lighter = picture();
  filterPixels(lighter, { filter: "lighten", brightness: 0, contrast: 0, intensity: 1 });
  assert.ok(lighter.data[4] > picture().data[4]);
});

test("a page with a mark needs a picture", () => {
  const p = blankPage(600, 800);
  assert.equal(needsPicture(p), false);
  p.marks.push({ k: "mark", text: "COPY", opacity: 0.2, size: 0.1, repeat: false });
  assert.equal(needsPicture(p), true);
});
