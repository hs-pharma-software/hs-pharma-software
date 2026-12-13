// Compressing to a size limit: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitPicture } from "../tools/target.ts";

// A stand-in picture whose size grows with its area and quality, as a JPEG's does.
const camera = async (scale: number, quality: number) => new Uint8Array(Math.round(4_000_000 * scale * scale * quality));

for (const kb of [20, 50, 500, 800]) {
  test(`a large photo is brought under ${kb} KB, and not far under`, async () => {
    const { bytes, fits } = await fitPicture(camera, kb * 1024);
    assert.ok(fits);
    assert.ok(bytes.length <= kb * 1024);
    assert.ok(bytes.length > kb * 1024 * 0.85);
  });
}

test("a limit nothing can reach gives the smallest there is and says so", async () => {
  const { bytes, fits } = await fitPicture(async () => new Uint8Array(5000), 1000);
  assert.equal(fits, false);
  assert.equal(bytes.length, 5000);
});
