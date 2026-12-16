import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { liveShop, world } from "./helpers.ts";
import type { World } from "./helpers.ts";
import { convertNext, detectKind } from "../src/server/documents.ts";
import { sweep } from "../src/server/printing.ts";

let w: World;
let shop: Awaited<ReturnType<typeof liveShop>>;
before(async () => {
  process.env.PRINTLY_SOFFICE = process.execPath; // "a converter is installed"; the test converts itself
  w = await world();
  shop = await liveShop(w, { planId: "growth" });
});
after(() => w.db.close());

/** Enough of an Office file to be recognised: a zip header and the part name. */
const office = (part: string) => new Uint8Array(Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from(`${part} the original file`)]));
const twoPages = async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  doc.addPage();
  return new Uint8Array(await doc.save());
};

async function upload(name: string, bytes: Uint8Array, n: number) {
  const { token } = await w.ok("POST", `/public/shops/${shop.slug}/sessions`, { headers: { "x-forwarded-for": `10.7.0.${n}` } });
  const headers = { "x-upload-token": token as string };
  const doc = await w.ok("POST", "/public/documents", { raw: bytes, headers: { ...headers, "x-file-name": encodeURIComponent(name) } });
  return { headers, doc };
}

test("Word, Excel and PowerPoint are recognised by their contents; macros are refused", () => {
  assert.equal(detectKind(office("word/document.xml")), "docx");
  assert.equal(detectKind(office("xl/workbook.xml")), "xlsx");
  assert.equal(detectKind(office("ppt/presentation.xml")), "pptx");
  assert.throws(() => detectKind(office("xl/workbook.xml xl/vbaProject.bin")), /macros/);
  assert.throws(() => detectKind(office("something/else.xml")), /Upload a PDF/);
});

test("an Excel file is converted, and the customer can preview the PDF", async () => {
  const { headers, doc } = await upload("marks.xlsx", office("xl/workbook.xml"), 1);
  assert.equal(doc.status, "converting");
  let given = "";
  await convertNext(w.db, w.storage, async (_bytes, kind) => ((given = kind), twoPages()));
  assert.equal(given, "xlsx");
  const [ready] = await w.ok("GET", "/public/documents", { headers });
  assert.deepEqual([ready.status, ready.pages, ready.shopPrints], ["ready", 2, false]);
  const preview = await w.call("GET", `/public/documents/${doc.id}/preview`, { headers });
  assert.equal(preview.headers.get("content-type"), "application/pdf");
});

test("preview not right: the shop downloads the original only after payment, then the file is deleted", async () => {
  const original = office("ppt/presentation.xml");
  const { headers, doc } = await upload("My slides.pptx", original, 2);
  await convertNext(w.db, w.storage, twoPages);
  const changed = await w.ok("POST", `/public/documents/${doc.id}/shop-print`, { headers, body: { on: true } });
  assert.equal(changed.shopPrints, true);

  const items = [{ documentId: doc.id, options: { paper: "A4", colour: false, duplex: "none", copies: 1, pages: "all", scaling: "fit", orientation: "auto" } }];
  const { totalPaisa } = await w.ok("POST", "/public/quote", { headers, body: { items } });
  const placed = await w.ok("POST", "/public/orders", { headers, body: { items, payMethod: "cash", expectedTotalPaisa: totalPaisa } });

  const [order] = await w.ok("GET", "/shop/queue", { token: shop.owner });
  const [job] = order.jobs;
  assert.deepEqual([job.by_hand, job.file_name], [true, "My slides.pptx"]);
  assert.equal((await w.call("GET", `/shop/jobs/${job.id}/original`, { token: shop.owner })).status, 409, "not before payment");

  await w.ok("POST", `/shop/orders/${order.id}/cash`, { token: shop.owner, body: { amountPaisa: totalPaisa } });
  // It waits for a person: the print agent is never given it.
  const claim = await w.ok("POST", "/agent/claim", { token: shop.agent, body: {} });
  assert.equal(claim.job, null);

  const other = await liveShop(w, { planId: "growth" });
  assert.equal((await w.call("GET", `/shop/jobs/${job.id}/original`, { token: other.owner })).status, 404, "another shop can't");
  assert.equal((await w.call("GET", `/shop/jobs/${job.id}/original`)).status, 401, "nor can a stranger");

  const file = await w.call("GET", `/shop/jobs/${job.id}/original`, { token: shop.owner });
  assert.equal(file.status, 200);
  assert.deepEqual(Buffer.from(file.data), Buffer.from(original));
  assert.match(file.headers.get("content-disposition") ?? "", /attachment;.*My%20slides\.pptx/);

  await w.ok("POST", `/shop/jobs/${job.id}/printed`, { token: shop.owner, body: {} });
  assert.equal((await w.ok("GET", "/public/order", { headers: { "x-tracking-token": placed.trackingToken } })).status, "completed");
  assert.equal((await w.call("GET", `/shop/jobs/${job.id}/original`, { token: shop.owner })).status, 409);
  await sweep(w.db, w.storage);
  // Held out of reach for an hour, then deleted.
  const [held] = await w.db.query("SELECT deleted_at, hold_until FROM documents WHERE id=$1", [doc.id]);
  assert.ok(!held.deleted_at && held.hold_until);
  await w.db.query("UPDATE documents SET hold_until = now() - interval '1 minute' WHERE id=$1", [doc.id]);
  await sweep(w.db, w.storage);
  const [{ deleted_at }] = await w.db.query("SELECT deleted_at FROM documents WHERE id=$1", [doc.id]);
  assert.ok(deleted_at);
});

test("a PDF can't be flagged for the shop to open", async () => {
  const { headers, doc } = await upload("a.pdf", await twoPages(), 3);
  assert.equal((await w.call("POST", `/public/documents/${doc.id}/shop-print`, { headers, body: { on: true } })).status, 400);
});
