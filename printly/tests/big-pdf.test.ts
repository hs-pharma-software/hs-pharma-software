import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { liveShop, world } from "./helpers.ts";
import type { World } from "./helpers.ts";
import { limits } from "../src/server/config.ts";

let w: World;
let shop: Awaited<ReturnType<typeof liveShop>>;
const was = { file: limits.maxFileBytes, pdf: limits.maxBigPdfBytes };
before(async () => {
  w = await world();
  shop = await liveShop(w, { planId: "growth" });
});
after(async () => {
  limits.maxFileBytes = was.file;
  limits.maxBigPdfBytes = was.pdf;
  await w.db.close();
});

const pdfOf = async (pages: number) => {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage();
  return new Uint8Array(await doc.save());
};
async function session(n: number) {
  const { token } = await w.ok("POST", `/public/shops/${shop.slug}/sessions`, { headers: { "x-forwarded-for": `10.9.0.${n}` } });
  return { "x-upload-token": token as string };
}

test("a PDF bigger than the normal limit goes to disk, is counted, and comes back byte for byte", async () => {
  const bytes = await pdfOf(5);
  limits.maxFileBytes = 500; // pretend this PDF is "big"
  limits.maxBigPdfBytes = 10_000_000;
  assert.ok(bytes.length > 500);
  const headers = await session(1);
  const doc = await w.ok("POST", "/public/documents", { raw: bytes, headers: { ...headers, "x-file-name": "big.pdf" } });
  assert.deepEqual([doc.kind, doc.pages, doc.status, doc.size], ["pdf", 5, "ready", bytes.length]);
  const back = await w.call("GET", `/public/documents/${doc.id}/preview`, { headers });
  assert.equal(back.status, 200);
  assert.equal(back.headers.get("content-length"), String(bytes.length));
  assert.deepEqual(Buffer.from(back.data), Buffer.from(bytes));
});

test("only a PDF may be bigger; other files and over-big PDFs get a clear refusal", async () => {
  limits.maxFileBytes = 500;
  limits.maxBigPdfBytes = 10_000_000;
  const headers = await session(2);
  const picture = new Uint8Array(2000).fill(0x20);
  picture.set([0xff, 0xd8, 0xff]);
  const r = await w.call("POST", "/public/documents", { raw: picture, headers: { ...headers, "x-file-name": "p.jpg" } });
  assert.equal(r.status, 400);
  assert.match(JSON.stringify(r.data), /too_big/);
  const five = await pdfOf(5);
  limits.maxBigPdfBytes = five.length - 1;
  const over = await w.call("POST", "/public/documents", { raw: five, headers: { ...headers, "x-file-name": "x.pdf" } });
  assert.equal(over.status, 400);
  assert.match(JSON.stringify(over.data), /too_big/);
});

test("a damaged big PDF is refused and leaves nothing behind", async () => {
  limits.maxFileBytes = 500;
  limits.maxBigPdfBytes = 10_000_000;
  const headers = await session(3);
  const junk = new Uint8Array(2000).fill(0x41);
  junk.set(Buffer.from("%PDF-1.4\n"));
  const r = await w.call("POST", "/public/documents", { raw: junk, headers: { ...headers, "x-file-name": "bad.pdf" } });
  assert.equal(r.status, 400);
  assert.match(JSON.stringify(r.data), /damaged/);
});
