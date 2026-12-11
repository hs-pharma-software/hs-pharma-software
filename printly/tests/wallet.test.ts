import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { customer, liveShop, options, placeOrder, queueOrder, status, world } from "./helpers.ts";
import type { World } from "./helpers.ts";
import { open, seal } from "../src/server/gateways.ts";

let w: World;
let shop: Awaited<ReturnType<typeof liveShop>>;
before(async () => {
  process.env.PRINTLY_DATA_KEY_FILE = join(mkdtempSync(join(tmpdir(), "printly-key-")), "key");
  w = await world();
  shop = await liveShop(w, { planId: "growth" });
});
after(() => w.db.close());

let people = 0;
async function person(inviteCode = "") {
  const n = ++people;
  const { token } = await w.ok("POST", "/customer/signup", {
    headers: { "x-forwarded-for": `10.5.0.${n}` },
    body: { name: `Person ${n}`, phone: `0300000${String(n).padStart(4, "0")}`, password: "secret1", inviteCode },
  });
  const headers = { "x-customer-token": token as string };
  const me = () => w.ok("GET", "/customer/me", { headers });
  return { headers, me, id: (await me()).userId as string };
}

const switchOn = (body: Record<string, unknown> = {}) =>
  w.ok("POST", "/admin/wallet/settings", { token: w.admin, body: { enabled: true, accounts: { jazzcash: "PrintLey 0300 0000000" }, social: { facebook: "https://facebook.com/printley" }, ...body } });

async function topUp(p: Awaited<ReturnType<typeof person>>, amountPaisa: number, reference: string) {
  await w.ok("POST", "/customer/topups", { headers: p.headers, body: { method: "jazzcash", amountPaisa, reference } });
  const pending = (await w.ok("GET", "/admin/wallet", { token: w.admin })).pending;
  const row = pending.find((t: any) => t.reference === reference);
  await w.ok("POST", `/admin/topups/${row.id}/decision`, { token: w.admin, body: { approve: true } });
  return row.id as string;
}

/** A 3-page black and white order (Rs 30), paid from the wallet. */
async function walletOrder(p: Awaited<ReturnType<typeof person>>) {
  const c = await customer(w, shop.slug);
  const items = [{ documentId: c.doc.id, options: options() }];
  const res = await w.call("POST", "/public/orders", { headers: { ...c.upload, ...p.headers }, body: { items, payMethod: "wallet", expectedTotalPaisa: 3000 } });
  return { res, tracking: { "x-tracking-token": res.data.trackingToken as string }, code: res.data.collectionCode as string };
}

const claim = async () => (await w.ok("POST", "/agent/claim", { token: shop.agent, body: {} })).job;
async function finish(job: any) {
  for (const s of ["submitting", "completed"]) await w.ok("POST", `/agent/jobs/${job.jobId}/status`, { token: shop.agent, body: { attemptId: job.attemptId, status: s } });
}
async function drain() {
  for (let job = await claim(); job; job = await claim()) await finish(job);
}

test("the wallet is off until the Super Admin switches it on", async () => {
  const p = await person();
  assert.equal((await p.me()).walletOn, false);
  assert.equal((await w.call("POST", "/customer/topups", { headers: p.headers, body: { method: "jazzcash", amountPaisa: 10000, reference: "T0" } })).status, 400);
  assert.equal((await walletOrder(p)).res.status, 400);
  assert.equal((await w.call("POST", "/admin/wallet/settings", { token: shop.owner, body: { enabled: true } })).status, 403);
  assert.equal((await w.call("POST", "/admin/wallet/settings", { token: w.admin, body: { enabled: true } })).status, 400);
  await switchOn();
  assert.equal((await p.me()).walletOn, true);
});

test("accounts: one per number, however it is written", async () => {
  const body = { name: "A", phone: "+92 301 2345678", password: "secret1" };
  await w.ok("POST", "/customer/signup", { headers: { "x-forwarded-for": "10.6.0.1" }, body });
  assert.equal((await w.call("POST", "/customer/signup", { headers: { "x-forwarded-for": "10.6.0.2" }, body: { ...body, phone: "03012345678" } })).status, 409);
  await w.ok("POST", "/customer/login", { body: { phone: "0301-2345678", password: "secret1" } });
  assert.equal((await w.call("POST", "/customer/login", { body: { phone: "03012345678", password: "wrong!!" } })).status, 401);
  assert.equal((await w.call("GET", "/customer/me")).status, 401);
});

test("money enters only when approved, once, and one transaction id can't be reused", async () => {
  const p = await person(), other = await person();
  await w.ok("POST", "/customer/topups", { headers: p.headers, body: { method: "jazzcash", amountPaisa: 10000, reference: "TID-1" } });
  assert.equal((await p.me()).balancePaisa, 0);
  assert.equal((await w.call("POST", "/customer/topups", { headers: other.headers, body: { method: "jazzcash", amountPaisa: 10000, reference: "tid-1" } })).status, 409);
  const [row] = (await w.ok("GET", "/admin/wallet", { token: w.admin })).pending;
  await w.ok("POST", `/admin/topups/${row.id}/decision`, { token: w.admin, body: { approve: true } });
  assert.equal((await w.call("POST", `/admin/topups/${row.id}/decision`, { token: w.admin, body: { approve: true } })).status, 409);
  assert.equal((await p.me()).balancePaisa, 10000);
});

test("a wallet print is paid at once, never overspends, and the platform owes the shop", async () => {
  const p = await person();
  await topUp(p, 5000, "TID-2");
  const first = await walletOrder(p);
  assert.equal(first.res.status, 200);
  assert.equal(await status(w, first.tracking), "queued");
  assert.equal((await p.me()).balancePaisa, 2000);
  assert.equal((await walletOrder(p)).res.data.code, "low_balance");
  assert.equal((await p.me()).balancePaisa, 2000);

  const owed = (await w.ok("GET", "/shop/overview", { token: shop.owner })).walletOwedPaisa;
  assert.equal(owed, 3000);
  assert.equal((await w.call("POST", "/admin/settlements", { token: w.admin, body: { tenantId: shop.tenantId, amountPaisa: 3001, reference: "x" } })).status, 409);
  await w.ok("POST", "/admin/settlements", { token: w.admin, body: { tenantId: shop.tenantId, amountPaisa: 3000, reference: "BANK-9" } });
  assert.equal((await w.ok("GET", "/shop/overview", { token: shop.owner })).walletOwedPaisa, 0);
  await drain();
});

test("refunding a wallet print returns the money to the wallet by itself", async () => {
  const p = await person();
  await topUp(p, 5000, "TID-3");
  await w.ok("POST", "/shop/printing", { token: shop.owner, body: { autoPrint: false } });
  const order = await walletOrder(p);
  const row = await queueOrder(w, shop.owner, order.code);
  await w.ok("POST", `/shop/orders/${row.id}/refund`, { token: shop.owner, body: { reason: "Out of paper" } });
  assert.equal(await status(w, order.tracking), "refunded");
  assert.equal((await p.me()).balancePaisa, 5000);
});

test("auto-print off: a wallet order waits for the shop's Print button; cash confirmation always prints", async () => {
  const p = await person();
  await topUp(p, 5000, "TID-4");
  await w.ok("POST", "/shop/printing", { token: shop.owner, body: { autoPrint: false } });
  const order = await walletOrder(p);
  assert.equal(await claim(), null);
  const row = await queueOrder(w, shop.owner, order.code);
  await w.ok("POST", `/shop/orders/${row.id}/print`, { token: shop.owner, body: {} });
  assert.equal((await w.call("POST", `/shop/orders/${row.id}/print`, { token: shop.owner, body: {} })).status, 409);
  await drain();
  assert.equal(await status(w, order.tracking), "completed");

  const cash = await placeOrder(w, shop.slug);
  const cashRow = await queueOrder(w, shop.owner, cash.collectionCode);
  await w.ok("POST", `/shop/orders/${cashRow.id}/cash`, { token: shop.owner, body: { amountPaisa: 3000 } });
  assert.equal(await status(w, cash.tracking), "queued");
  await drain();
  await w.ok("POST", "/shop/printing", { token: shop.owner, body: { autoPrint: true } });
});

test("invite reward: only after the friend really pays, and only once", async () => {
  const inviter = await person();
  const friend = await person(inviter.id);
  assert.equal((await inviter.me()).balancePaisa, 0);
  assert.equal((await inviter.me()).invite.joined, 1);
  await topUp(friend, 10000, "TID-5");
  await walletOrder(friend);
  await walletOrder(friend);
  assert.equal((await inviter.me()).balancePaisa, 1000);
  assert.equal((await inviter.me()).invite.rewarded, 1);
  await drain();
  assert.equal((await w.call("POST", "/customer/signup", { headers: { "x-forwarded-for": "10.7.0.1" }, body: { name: "B", phone: "03111111111", password: "secret1", inviteCode: "NOPE99" } })).status, 400);
});

test("follow reward: once per page, and only for pages the platform listed", async () => {
  const p = await person();
  await w.ok("POST", "/customer/follow/facebook", { headers: p.headers, body: {} });
  assert.equal((await w.call("POST", "/customer/follow/facebook", { headers: p.headers, body: {} })).status, 409);
  assert.equal((await w.call("POST", "/customer/follow/instagram", { headers: p.headers, body: {} })).status, 404);
  assert.equal((await p.me()).balancePaisa, 1000);
});

test("each kind of work goes to the printer the shop chose", async () => {
  const laser = { systemName: "HP LaserJet P3015", health: "ready", capabilities: { colour: false, duplex: true, paper: ["A4"] } };
  const ink = { systemName: "Epson L3250", health: "ready", capabilities: { colour: true, duplex: false, paper: ["A4"] } };
  await w.ok("POST", "/agent/heartbeat", { token: shop.agent, body: { printers: [ink, laser] } });
  const settings = await w.ok("GET", "/agent/settings", { token: shop.agent });
  const id = (name: string) => settings.printers.find((x: any) => x.system_name === name).id;
  assert.equal((await w.call("POST", "/agent/settings", { token: shop.agent, body: { colourPrinterId: id("HP LaserJet P3015") } })).status, 400);
  await w.ok("POST", "/agent/settings", { token: shop.agent, body: { bwPrinterId: id("HP LaserJet P3015"), colourPrinterId: id("Epson L3250") } });

  for (const [colour, expected] of [[false, "HP LaserJet P3015"], [true, "Epson L3250"]] as const) {
    const order = await placeOrder(w, shop.slug, "cash", { colour });
    const row = await queueOrder(w, shop.owner, order.collectionCode);
    await w.ok("POST", `/shop/orders/${row.id}/cash`, { token: shop.owner, body: { amountPaisa: order.totalPaisa } });
    const job = await claim();
    assert.equal(job.printer, expected);
    await finish(job);
  }

  // The B&W printer runs out of paper: the job waits for it rather than going to the colour one.
  const order = await placeOrder(w, shop.slug);
  await w.ok("POST", "/agent/heartbeat", { token: shop.agent, body: { printers: [ink, { ...laser, health: "paper_out" }] } });
  const row = await queueOrder(w, shop.owner, order.collectionCode);
  await w.ok("POST", `/shop/orders/${row.id}/cash`, { token: shop.owner, body: { amountPaisa: order.totalPaisa } });
  assert.equal(await claim(), null);
  await w.ok("POST", "/agent/heartbeat", { token: shop.agent, body: { printers: [ink, laser] } });
  assert.equal((await claim()).printer, "HP LaserJet P3015");
});

test("shop QR: the owner uploads a picture, the customer paying by transfer sees it", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const upload = (raw: Uint8Array, token = shop.owner) => w.call("POST", "/shop/qr/jazzcash", { token, raw });
  assert.equal((await upload(new TextEncoder().encode("<svg onload=alert(1)>"))).status, 400);
  assert.equal((await upload(png)).status, 200);
  const page = await w.ok("GET", `/public/shops/${shop.slug}`);
  assert.deepEqual(page.payments.qr, ["jazzcash"]);
  assert.equal(page.payments.transfer, true);
  const image = await w.call("GET", `/public/shops/${shop.slug}/qr/jazzcash?download=1`);
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.match(image.headers.get("content-disposition")!, /attachment/);
  const order = await placeOrder(w, shop.slug, "transfer");
  assert.deepEqual((await w.ok("GET", "/public/order", { headers: order.tracking })).qr, ["jazzcash"]);
  assert.equal((await upload(new Uint8Array())).status, 200);
  assert.equal((await w.call("GET", `/public/shops/${shop.slug}/qr/jazzcash`)).status, 404);
});

test("gateway credentials are encrypted, never sent back, and can't go live before they are connected", async () => {
  assert.equal(open(seal("s3cret")), "s3cret");
  await w.ok("POST", "/admin/gateways/jazzcash", { token: w.admin, body: { merchantId: "MC1", secretKey: "very-secret", password: "pw" } });
  const list = await w.ok("GET", "/admin/gateways", { token: w.admin });
  assert.equal(list.find((g: any) => g.key === "jazzcash").hasSecretKey, true);
  assert.ok(!JSON.stringify(list).includes("very-secret"));
  const [row] = await w.db.query("SELECT value FROM settings WHERE key='gateways'");
  assert.ok(!JSON.stringify(row.value).includes("very-secret"));
  assert.equal((await w.call("POST", "/admin/gateways/jazzcash", { token: w.admin, body: { live: true } })).data.code, "not_connected");
  assert.deepEqual((await w.ok("GET", `/public/shops/${shop.slug}`)).payments.online, []);
  assert.equal((await w.call("GET", "/admin/gateways", { token: shop.owner })).status, 403);
});

test("a forgotten password is reset by platform staff, then changed by the customer", async () => {
  const p = await person();
  const phone = `0300000${String(people).padStart(4, "0")}`;
  const login = (password: string) => w.ok("POST", "/customer/login", { headers: { "x-forwarded-for": "10.6.0.1" }, body: { phone, password } });
  const code = async (...a: Parameters<World["call"]>) => (await w.call(...a)).status;
  assert.equal(await code("POST", "/admin/customers/reset-password", { token: shop.owner, body: { phone } }), 403);

  const given = await w.ok("POST", "/admin/customers/reset-password", { token: w.admin, body: { phone } });
  assert.equal(given.userId, p.id);
  assert.equal(await code("GET", "/customer/me", { headers: p.headers }), 401, "old phones are signed out");
  const { token } = await login(given.password);
  const headers = { "x-customer-token": token as string };
  assert.equal(await code("POST", "/customer/password", { headers, body: { current: "wrong-one", password: "new-secret" } }), 400);
  await w.ok("POST", "/customer/password", { headers, body: { current: given.password, password: "new-secret" } });
  assert.ok((await login("new-secret")).token);
});

test("a customer counts as paying only after money has really moved", async () => {
  await switchOn();
  const p = await person();
  assert.equal((await p.me()).paid, false);
  // Asking for a top-up is not paying.
  await w.ok("POST", "/customer/topups", { headers: p.headers, body: { method: "jazzcash", amountPaisa: 20000, reference: "PAID-1" } });
  assert.equal((await p.me()).paid, false);
  const row = (await w.ok("GET", "/admin/wallet", { token: w.admin })).pending.find((t: any) => t.reference === "PAID-1");
  await w.ok("POST", `/admin/topups/${row.id}/decision`, { token: w.admin, body: { approve: true } });
  assert.equal((await p.me()).paid, true);
});

test("a cash print paid while signed in makes a paying customer", async () => {
  const p = await person();
  const c = await customer(w, shop.slug);
  const items = [{ documentId: c.doc.id, options: options() }];
  const order = await w.ok("POST", "/public/orders", { headers: { ...c.upload, ...p.headers }, body: { items, payMethod: "cash", expectedTotalPaisa: 3000 } });
  assert.equal((await p.me()).paid, false);
  const queued = await queueOrder(w, shop.owner, order.collectionCode);
  await w.ok("POST", `/shop/orders/${queued.id}/cash`, { token: shop.owner, body: { amountPaisa: 3000 } });
  assert.equal((await p.me()).paid, true);
});
