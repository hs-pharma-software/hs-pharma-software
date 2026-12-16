/** Photo sizes, on-screen adjustment and the printer settings chosen for them. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { place, readLayout, turnFor } from "../src/layout.ts";
import { printSettings } from "../agent/src/windows.ts";
import { hasPhotoPaper, needsSetUp, photoSizes, pickSettings } from "../agent/src/settings.ts";
import type { Features } from "../agent/src/settings.ts";
import { liveShop, options, pdfOf, queueOrder, world } from "./helpers.ts";
import type { World } from "./helpers.ts";

const INKJET = { systemName: "Inkjet", health: "ready", capabilities: { colour: true, duplex: false, paper: ["A4"], auto: true, photo: true, sizes: ["4x6", "A4"] } };

const EPSON: Features = {
  PageMediaType: { name: "psk:PageMediaType", options: [{ name: "psk:Plain", label: "Plain paper" }, { name: "ns0:Glossy", label: "Epson Premium Glossy" }, { name: "ns0:Matte", label: "Matte Paper - Heavyweight" }] },
  PageOutputQuality: { name: "psk:PageOutputQuality", options: [{ name: "psk:Normal", label: "Standard" }, { name: "psk:High", label: "High" }] },
  PageMediaSize: { name: "psk:PageMediaSize", options: [{ name: "psk:ISOA4", label: "A4", width: 210000, height: 297000 }, { name: "psk:NorthAmerica4x6", label: "4 x 6 in", width: 101600, height: 152400 }] },
  PageBorderless: { name: "psk:PageBorderless", options: [{ name: "psk:Borderless", label: "Borderless" }, { name: "psk:None", label: "" }] },
};

test("the driver's own names are matched to what the job asks for", () => {
  assert.equal(hasPhotoPaper(EPSON), true);
  assert.deepEqual(photoSizes(EPSON), ["4x6", "A4"]);
  const picked = (job: Parameters<typeof pickSettings>[1]) => pickSettings(EPSON, job).map((p) => p.option);
  assert.deepEqual(picked({ media: "photo", photoSize: "4x6", quality: "high" }), ["ns0:Glossy", "psk:High", "psk:NorthAmerica4x6", "psk:Borderless"]);
  assert.deepEqual(picked({ media: "photo", finish: "matte" }), ["ns0:Matte"]);
  assert.deepEqual(picked({ media: "plain", quality: "high" }), ["psk:High"]);
  assert.equal(needsSetUp({ media: "plain", quality: "normal" }), false);
  // Layout chosen by hand: with a white border, or edge to edge, with or without a photo size.
  assert.deepEqual(picked({ media: "photo", photoSize: "4x6", borderless: false }), ["ns0:Glossy", "psk:NorthAmerica4x6", "psk:None"]);
  assert.deepEqual(picked({ borderless: true }), ["psk:Borderless"]);
  assert.equal(needsSetUp({ media: "plain", quality: "normal", borderless: false }), true);
  // A laser printer with no photo paper setting is not offered for photos.
  assert.equal(hasPhotoPaper({ PageMediaType: { name: "psk:PageMediaType", options: [{ name: "psk:Plain", label: "Plain (60 to 90 g/m2)" }, { name: "psk:Label", label: "Labels" }] } }), false);
});

test("a photo size is not overridden by the print program", () => {
  const job = { paper: "A4", colour: true, duplex: "none" as const, copies: 2, pages: "all", orientation: "auto" as const, scaling: "fit" as const };
  assert.match(printSettings(job), /paper=a4/);
  assert.doesNotMatch(printSettings({ ...job, photoSize: "4x6" }), /paper=/);
});

test("fit shows the whole page, fill covers the paper, and a wide page is turned", () => {
  const fit = place(100, 150, 300, 300, { mode: "fit", zoom: 1, x: 0, y: 0 });
  assert.deepEqual([fit.width, fit.height, fit.left, fit.top], [100, 100, 0, 25]);
  const fill = place(100, 150, 300, 300, { mode: "fill", zoom: 1, x: 0.1, y: 0 });
  assert.deepEqual([fill.width, fill.height, fill.left, fill.top], [150, 150, -15, 0]);
  assert.equal(turnFor(600, 400, { mode: "fit", zoom: 1, x: 0, y: 0 }), 90);
  assert.deepEqual(readLayout({ rotate: 45, mode: "x", zoom: 99, x: -5, y: "a" }), { mode: "fit", zoom: 4, x: -1, y: 0 });
});

let w: World;
let shop: Awaited<ReturnType<typeof liveShop>>;
before(async () => {
  w = await world();
  shop = await liveShop(w, { printer: INKJET });
  const rate = (media: string, perPagePaisa: number) => ({ paper: "A4", media, colour: true, duplex: false, perPagePaisa });
  await w.ok("POST", "/shop/rates", { token: shop.owner, body: { rates: [rate("plain", 4000), rate("photo", 9000)], extra: {} } });
});
after(() => w.db.close());

/** A one-page order, waiting at the counter for cash. */
async function waiting() {
  const { token } = await w.ok("POST", `/public/shops/${shop.slug}/sessions`);
  const headers = { "x-upload-token": token };
  const doc = await w.ok("POST", "/public/documents", { headers: { ...headers, "x-file-name": "file.pdf" }, raw: await pdfOf(1) });
  const items = [{ documentId: doc.id, options: options({ colour: true }) }];
  const o = await w.ok("POST", "/public/orders", { headers, body: { items, payMethod: "cash", expectedTotalPaisa: 4000 } });
  const find = async () => (await w.ok("GET", "/shop/queue", { token: shop.owner })).find((x: any) => x.collection_code === o.collectionCode);
  return { code: o.collectionCode as string, job: (await find()).jobs[0], find };
}
const sizeOf = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getPage(0).getSize();

test("the shop switches to a photo size, adjusts it on screen, and that is what prints", async () => {
  const { code, job } = await waiting();
  const mine = await w.ok("GET", "/shop/overview", { token: shop.owner });
  assert.deepEqual(mine.branch.printing, { auto: true, photo: true, sizes: ["4x6", "A4"] });

  const change = (body: object) => w.call("POST", `/shop/jobs/${job.id}/settings`, { token: shop.owner, body });
  // No photo printer was set up by hand: the computer sets this one up. High quality costs nothing extra until priced.
  const done = await change({ media: "photo", finish: "matte", quality: "high", photoSize: "4x6", layout: { mode: "fill", zoom: 1.2, x: 0.05, y: 0 } });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(done.data.totalPaisa, 9000);
  assert.equal((await change({ photoSize: "8x10" })).data.code, "unsupported");

  const order = await queueOrder(w, shop.owner, code);
  await w.ok("POST", `/shop/orders/${order.id}/cash`, { token: shop.owner, body: { amountPaisa: order.total_paisa } });
  const claimed = (await w.ok("POST", "/agent/claim", { token: shop.agent, body: {} })).job;
  assert.equal(claimed.options.photoSize, "4x6");
  assert.equal(claimed.options.finish, "matte");
  const file = await w.ok("GET", `/agent/jobs/${claimed.jobId}/document?attempt=${claimed.attemptId}`, { token: shop.agent });
  const size = await sizeOf(file);
  assert.equal(Math.round(size.width), 288);
  assert.equal(Math.round(size.height), 432);
  for (const status of ["submitting", "completed"]) await w.ok("POST", `/agent/jobs/${claimed.jobId}/status`, { token: shop.agent, body: { attemptId: claimed.attemptId, status } });
});

test("a photo size can have its own price, and going back to plain paper drops it", async () => {
  await w.ok("POST", "/shop/rates", { token: shop.owner, body: { rates: [{ paper: "A4", media: "plain", colour: true, duplex: false, perPagePaisa: 4000 }, { paper: "A4", media: "photo", colour: true, duplex: false, perPagePaisa: 9000 }], extra: { photoSizes: { "4x6": 5000 } } } });
  const { job, find } = await waiting();
  const change = (body: object) => w.ok("POST", `/shop/jobs/${job.id}/settings`, { token: shop.owner, body });
  assert.equal((await change({ media: "photo", photoSize: "4x6", finish: "glossy" })).totalPaisa, 5000);
  assert.equal((await change({ media: "plain", quality: "normal" })).totalPaisa, 4000);
  const plain = (await find()).jobs[0].options;
  assert.equal(plain.photoSize, undefined);
  assert.equal(plain.finish, undefined);
  const source = await w.ok("GET", `/shop/jobs/${job.id}/source`, { token: shop.owner });
  assert.ok(source.length > 0);
});

test("customers are offered paper type and quality without a hand-set printer, once priced", async () => {
  const page = async () => (await w.ok("GET", `/public/shops/${shop.slug}`)).services;
  const rates = [{ paper: "A4", media: "plain", colour: true, duplex: false, perPagePaisa: 4000 }];
  await w.ok("POST", "/shop/rates", { token: shop.owner, body: { rates, extra: {} } });
  assert.equal((await page()).photoPaper, null);
  assert.deepEqual((await page()).highQuality, { plain: false, photo: false });
  await w.ok("POST", "/shop/rates", { token: shop.owner, body: { rates: [...rates, { ...rates[0], media: "photo", perPagePaisa: 9000 }], extra: { high: { plain: 0, photo: 2000 } } } });
  assert.deepEqual((await page()).photoPaper, { colour: true, duplex: false, paper: ["A4"] });
  assert.deepEqual((await page()).highQuality, { plain: true, photo: true });
});
