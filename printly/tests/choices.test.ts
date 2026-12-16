/** Paper type, quality, CNIC and photo-sheet prices, the shop's View button and settings changes. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { liveShop, options, pdfOf, queueOrder, world } from "./helpers.ts";
import type { World } from "./helpers.ts";

const LASER = { systemName: "Laser", health: "ready", capabilities: { colour: true, duplex: true, paper: ["A4"] } };
const PHOTO = { systemName: "Epson (Photo Paper)", health: "ready", capabilities: { colour: true, duplex: false, paper: ["A4"] } };

let w: World;
let shop: Awaited<ReturnType<typeof liveShop>>;
let photoPrinter: string;
before(async () => {
  w = await world();
  shop = await liveShop(w, { printer: LASER });
  await w.ok("POST", "/agent/heartbeat", { token: shop.agent, body: { version: "0.1.0", printers: [LASER, PHOTO] } });
  photoPrinter = (await w.ok("GET", "/shop/devices", { token: shop.owner })).printers.find((p: any) => p.system_name === PHOTO.systemName).id;
});
after(() => w.db.close());

const rate = (media: string, colour: boolean, duplex: boolean, perPagePaisa: number) => ({ paper: "A4", media, colour, duplex, perPagePaisa });
const RATES = [rate("plain", false, false, 1000), rate("plain", false, true, 800), rate("plain", true, false, 4000), rate("photo", true, false, 9000)];
const EXTRA = { high: { plain: 500, photo: 2000 }, cnic: { bw: 3000, bwBulk: 2000, colour: 6000 }, photos: { photo: { 4: 15000, 8: 20000, 16: 30000, 25: 35000 } } };

async function upload(pages: number, product = "") {
  const { token } = await w.ok("POST", `/public/shops/${shop.slug}/sessions`);
  const headers = { "x-upload-token": token };
  const doc = await w.ok("POST", "/public/documents", { headers: { ...headers, "x-file-name": "file.pdf", ...(product ? { "x-product": product } : {}) }, raw: await pdfOf(pages) });
  return { headers, doc };
}
const quote = (u: Awaited<ReturnType<typeof upload>>, extra: Record<string, unknown>) => w.call("POST", "/public/quote", { headers: u.headers, body: { items: [{ documentId: u.doc.id, options: options(extra) }] } });
const price = async (u: Awaited<ReturnType<typeof upload>>, extra: Record<string, unknown>) => {
  const res = await quote(u, extra);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  return res.data.totalPaisa as number;
};
async function order(u: Awaited<ReturnType<typeof upload>>, extra: Record<string, unknown>) {
  const items = [{ documentId: u.doc.id, options: options(extra) }];
  const expectedTotalPaisa = await price(u, extra);
  const o = await w.ok("POST", "/public/orders", { headers: u.headers, body: { items, payMethod: "cash", expectedTotalPaisa } });
  return { ...o, queued: await queueOrder(w, shop.owner, o.collectionCode) };
}
const claim = async () => (await w.ok("POST", "/agent/claim", { token: shop.agent, body: {} })).job;
async function finish(job: any) {
  for (const status of ["submitting", "completed"]) await w.ok("POST", `/agent/jobs/${job.jobId}/status`, { token: shop.agent, body: { attemptId: job.attemptId, status } });
}

test("photo paper and high quality are offered only once the shop has set a printer and a price", async () => {
  await w.ok("POST", "/shop/rates", { token: shop.owner, body: { rates: RATES, extra: EXTRA } });
  let page = await w.ok("GET", `/public/shops/${shop.slug}`);
  assert.equal(page.services.photoPaper, null);
  assert.deepEqual(page.services.highQuality, { plain: false, photo: false });
  const u = await upload(1);
  assert.equal((await quote(u, { media: "photo", colour: true })).data.code, "unsupported");

  // A photo printer doesn't have to be switched on for ordinary prints, or count against the plan.
  await w.ok("POST", "/shop/printing", { token: shop.owner, body: { presets: { photo_normal: photoPrinter, photo_high: photoPrinter, plain_high: shop.printerId } } });
  page = await w.ok("GET", `/public/shops/${shop.slug}`);
  assert.deepEqual(page.services.photoPaper, { colour: true, duplex: false, paper: ["A4"] });
  assert.deepEqual(page.services.highQuality, { plain: true, photo: true });
});

test("the price follows the paper type, the quality and the sides", async () => {
  const one = await upload(1);
  assert.equal(await price(one, {}), 1000);
  assert.equal(await price(one, { colour: true }), 4000);
  assert.equal(await price(one, { colour: true, media: "photo" }), 9000);
  assert.equal(await price(one, { colour: true, media: "photo", quality: "high" }), 11000);
  assert.equal(await price(one, { quality: "high", copies: 3 }), 4500);
  const four = await upload(4);
  assert.equal(await price(four, {}), 4000);
  assert.equal(await price(four, { duplex: "long" }), 1600, "a double-sided price is for the sheet, both sides: 2 sheets at 800");
});

test("CNIC copies: per copy, with the bulk price above two", async () => {
  const sameSide = await upload(1, "cnic");
  assert.equal(sameSide.doc.product, "cnic");
  assert.equal(await price(sameSide, { copies: 1 }), 3000);
  assert.equal(await price(sameSide, { copies: 2 }), 6000);
  assert.equal(await price(sameSide, { copies: 3 }), 6000);
  assert.equal(await price(sameSide, { copies: 5 }), 10000);
  // No bulk price for colour: the single price applies.
  assert.equal(await price(sameSide, { colour: true, copies: 3 }), 18000);
  const bothSides = await upload(2, "cnic");
  assert.equal(await price(bothSides, { duplex: "long", copies: 1 }), 3000);
  // A long document can't claim the CNIC price.
  const long = await upload(3, "cnic");
  assert.equal(long.doc.product, null);
  assert.equal(await price(long, {}), 3000);
});

test("several CNIC copies on one sheet are each counted", async () => {
  const four = await upload(1, "cnic:4");
  assert.equal(four.doc.productCount, 4);
  // Four copies are above two, so the bulk price applies to each.
  assert.equal(await price(four, { copies: 1 }), 8000);
  assert.equal(await price(four, { copies: 2 }), 16000);
  assert.equal(await price(await upload(1, "cnic:2"), { copies: 1 }), 6000);
  assert.equal(await price(await upload(2, "cnic:8"), { duplex: "long", copies: 1 }), 16000);
  assert.equal((await upload(1, "cnic:9")).doc.product, null);
});

test("passport photo sheets are priced by how many photos are on them", async () => {
  for (const [count, paisa] of [[4, 15000], [8, 20000], [16, 30000], [25, 35000]]) {
    assert.equal(await price(await upload(1, `photos:${count}`), { colour: true, media: "photo" }), paisa);
  }
  // No sheet price on plain paper: the ordinary page price.
  assert.equal(await price(await upload(1, "photos:8"), { colour: true }), 4000);
});

test("a photo paper job goes to the photo printer, an ordinary one never does", async () => {
  const photo = await order(await upload(1), { colour: true, media: "photo" });
  await w.ok("POST", `/shop/orders/${photo.queued.id}/cash`, { token: shop.owner, body: { amountPaisa: photo.totalPaisa } });
  let job = await claim();
  assert.equal(job.printer, PHOTO.systemName);
  assert.equal(job.options.media, "photo");
  await finish(job);

  const plain = await order(await upload(2), { duplex: "long" });
  await w.ok("POST", `/shop/orders/${plain.queued.id}/cash`, { token: shop.owner, body: { amountPaisa: plain.totalPaisa } });
  job = await claim();
  assert.equal(job.printer, LASER.systemName);
  assert.equal(job.options.duplex, "long");
  await finish(job);
});

test("the shop can view the file and change settings before taking the cash", async () => {
  const o = await order(await upload(2), {});
  const [job] = o.queued.jobs;
  assert.equal(job.can_view, true);
  const file = await w.call("GET", `/shop/jobs/${job.id}/file`, { token: shop.owner });
  assert.equal(file.status, 200);
  assert.equal(Buffer.from(file.data).subarray(0, 4).toString(), "%PDF");
  // Another shop can't.
  const other = await liveShop(w);
  assert.equal((await w.call("GET", `/shop/jobs/${job.id}/file`, { token: other.owner })).status, 404);
  assert.equal((await w.call("POST", `/shop/jobs/${job.id}/settings`, { token: other.owner, body: { duplex: "long" } })).status, 404);

  const changed = await w.ok("POST", `/shop/jobs/${job.id}/settings`, { token: shop.owner, body: { duplex: "long" } });
  assert.equal(changed.totalPaisa, 800);
  assert.equal((await w.ok("GET", "/public/order", { headers: { "x-tracking-token": o.trackingToken } })).totalPaisa, 800);
  await w.ok("POST", `/shop/orders/${o.queued.id}/cash`, { token: shop.owner, body: { amountPaisa: 800 } });
  // Sent to the printer: nothing more to change.
  assert.equal((await w.call("POST", `/shop/jobs/${job.id}/settings`, { token: shop.owner, body: { duplex: "none" } })).status, 409);
  const claimed = await claim();
  assert.equal(claimed.options.duplex, "long");
  await finish(claimed);
  // Printed: the file is gone.
  assert.equal((await w.call("GET", `/shop/jobs/${job.id}/file`, { token: shop.owner })).status, 404);
});
