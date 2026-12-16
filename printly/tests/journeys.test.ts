import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { customer, liveShop, options, pdfOf, placeOrder, queueOrder, status, world } from "./helpers.ts";
import type { World } from "./helpers.ts";
import { signDemo } from "../src/server/orders.ts";
import { sweep } from "../src/server/printing.ts";

let w: World;
let shop: Awaited<ReturnType<typeof liveShop>>;
before(async () => {
  process.env.PRINTLY_DEMO_PAYMENTS = "1";
  w = await world();
  shop = await liveShop(w);
});
after(() => w.db.close());

const files = () => (existsSync(join(w.storageDir, "docs")) ? readdirSync(join(w.storageDir, "docs"), { recursive: true }).filter((f) => String(f).includes(".")) : []);
const claim = async () => (await w.ok("POST", "/agent/claim", { token: shop.agent, body: {} })).job;
const report = (job: any, s: string) => w.call("POST", `/agent/jobs/${job.jobId}/status`, { token: shop.agent, body: { attemptId: job.attemptId, status: s } });
async function drain() {
  for (let job = await claim(); job; job = await claim()) {
    await report(job, "submitting");
    await report(job, "completed");
  }
}

test("a shop is closed until every gate passes", async () => {
  await w.ok("POST", "/auth/signup", {
    headers: { "x-forwarded-for": "10.9.9.9" },
    body: { shopName: "Not Yet", ownerName: "A", email: "notyet@printly.test", password: "password123", phone: "03001234567", city: "Multan", address: "x", planId: "starter" },
  });
  const page = await w.ok("GET", "/public/shops/not-yet");
  assert.equal(page.open, false);
  assert.equal((await w.call("POST", "/public/shops/not-yet/sessions")).status, 409);
});

test("find shops: listed by city with the lowest price, and the owner can opt out", async () => {
  const w = await world();
  const s = await liveShop(w);
  const all = await w.ok("GET", "/public/shops");
  assert.equal(all.length, 1);
  assert.equal(all[0].city, "Lahore");
  assert.equal(all[0].open, true);
  assert.ok(all[0].fromPaisa > 0);
  assert.equal(all[0].id, undefined);
  assert.equal((await w.ok("GET", "/public/shops?city=lah")).length, 1);
  assert.equal((await w.ok("GET", "/public/shops?city=Karachi")).length, 0);
  assert.equal((await w.ok("GET", "/public/shops?city=%25")).length, 0);
  const overview = await w.ok("GET", "/shop/overview", { token: s.owner });
  await w.ok("POST", "/shop/branch", { token: s.owner, body: { branchId: overview.branch.id, listed: false } });
  assert.equal((await w.ok("GET", "/public/shops")).length, 0);
});

test("guest: upload, cash approval, exactly one dispatch, file deleted after printing", async () => {
  const order = await placeOrder(w, shop.slug);
  assert.equal(order.totalPaisa, 3000);
  assert.equal(order.collectionCode.length, 4);
  assert.equal(await status(w, order.tracking), "awaiting_cash_approval");
  assert.equal(await claim(), null, "nothing prints before the cash is confirmed");

  const row = await queueOrder(w, shop.owner, order.collectionCode);
  assert.ok(!JSON.stringify(row).includes("notes.pdf"), "staff never see the file name");
  assert.equal((await w.call("POST", `/shop/orders/${row.id}/cash`, { token: shop.owner, body: { amountPaisa: 2999 } })).status, 400);
  const both = await Promise.all([0, 1].map(() => w.call("POST", `/shop/orders/${row.id}/cash`, { token: shop.owner, body: { amountPaisa: 3000 } })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], "confirming twice releases once");

  const job = await claim();
  assert.equal(job.printer, "Test Laser");
  assert.equal(await claim(), null, "no second dispatch while the first is held");
  const file = await w.ok("GET", `/agent/jobs/${job.jobId}/document?attempt=${job.attemptId}`, { token: shop.agent });
  assert.equal((await PDFDocument.load(file)).getPageCount(), 3);
  for (const s of ["submitting", "submitted", "printing", "completed"]) assert.equal((await report(job, s)).status, 200, s);
  assert.equal(await status(w, order.tracking), "completed");
  assert.equal(files().length, 1, "kept out of reach for an hour after printing, so Super Admin can bring it back");
  await w.db.query("UPDATE documents SET hold_until = now() - interval '1 minute' WHERE hold_until IS NOT NULL");
  await sweep(w.db, w.storage);
  assert.equal(files().length, 0, "then it is gone");
  assert.equal(await claim(), null);
});

test("price comes from the server: ranges, copies, duplex, and a tampered total", async () => {
  const c = await customer(w, shop.slug, 5);
  const price = async (o: Record<string, unknown>) => (await w.ok("POST", "/public/quote", { headers: c.upload, body: { items: [{ documentId: c.doc.id, options: options(o) }] } })).lines[0];
  assert.deepEqual([(await price({ pages: "1-3,5", copies: 2 })).pricePaisa, (await price({ pages: "1-3,5", copies: 2 })).sheets], [8000, 8]);
  const duplex = await price({ duplex: "long" });
  assert.deepEqual([duplex.pricePaisa, duplex.sheets], [2400, 3], "5 pages both sides is 3 sheets at 800 a sheet");
  const single = await price({ duplex: "long", pages: "2" });
  assert.equal(single.pricePaisa, 1000, "one page is charged single-sided");
  const items = [{ documentId: c.doc.id, options: options() }];
  const res = await w.call("POST", "/public/orders", { headers: c.upload, body: { items, payMethod: "cash", expectedTotalPaisa: 1 } });
  assert.equal(res.data.code, "price_changed");
});

test("settings the printer can't do are refused before payment", async () => {
  const c = await customer(w, shop.slug);
  for (const o of [{ colour: true }, { paper: "A3" }]) {
    const res = await w.call("POST", "/public/quote", { headers: c.upload, body: { items: [{ documentId: c.doc.id, options: options(o) }] } });
    assert.equal(res.data.code, "unsupported");
  }
  const range = await w.call("POST", "/public/quote", { headers: c.upload, body: { items: [{ documentId: c.doc.id, options: options({ pages: "4" }) }] } });
  assert.equal(range.data.code, "bad_pages");
});

test("bad files are refused with a reason", async () => {
  const { token } = await w.ok("POST", `/public/shops/${shop.slug}/sessions`);
  const send = async (raw: Uint8Array) => (await w.call("POST", "/public/documents", { headers: { "x-upload-token": token }, raw })).data.code;
  assert.equal(await send(new TextEncoder().encode("MZ not a document")), "bad_type");
  assert.equal(await send(new TextEncoder().encode("%PDF-1.7 broken")), "damaged");
  assert.equal(await send(new TextEncoder().encode("PK word/document.xml vbaProject.bin")), "macros");
  assert.equal(await send(await pdfOf(201)), "too_long");
});

test("a bank transfer prints nothing until the shop verifies it", async () => {
  await w.ok("POST", "/shop/branch", { token: shop.owner, body: { transferDetails: "Bank X, account 123" } });
  const order = await placeOrder(w, shop.slug, "transfer");
  await w.ok("POST", "/public/order/transfer", { headers: order.tracking, body: { reference: "TX123" } });
  assert.equal(await status(w, order.tracking), "verifying_payment");
  assert.equal(await claim(), null);
  const row = await queueOrder(w, shop.owner, order.collectionCode);
  await w.ok("POST", `/shop/orders/${row.id}/transfer`, { token: shop.owner, body: { approve: true } });
  assert.equal(await status(w, order.tracking), "queued");
  await drain();
});

const hook = (event: object, signature?: string) => {
  const body = JSON.stringify(event);
  return w.call("POST", "/webhooks/demo", { body, headers: { "x-signature": signature ?? signDemo(body) } });
};

test("online payment: bad signature and wrong amount refused, replay does nothing", async () => {
  const order = await placeOrder(w, shop.slug, "online");
  const { reference } = await w.ok("POST", "/public/order/pay-online", { headers: order.tracking, body: {} });
  const event = { eventId: "e1", reference, amountPaisa: 3000, currency: "PKR", status: "success" };
  assert.equal((await hook(event, "0".repeat(64))).status, 401);
  assert.equal((await hook({ ...event, eventId: "e0", amountPaisa: 1 })).data.result, "amount_mismatch");
  assert.equal(await status(w, order.tracking), "awaiting_payment");
  assert.equal((await hook(event)).data.result, "paid");
  assert.equal((await hook(event)).data.result, "duplicate");
  assert.equal((await hook({ ...event, eventId: "e2" })).data.result, "already_recorded");
  const [{ n }] = await w.db.query("SELECT count(*)::int AS n FROM ledger_entries WHERE kind='sale_online'");
  assert.equal(n, 1);
  assert.ok(await claim().then(async (job) => (await report(job, "submitting"), await report(job, "completed"), job)));
  assert.equal(await claim(), null);
});

test("payment that arrives after the order expired is owed back, not printed", async () => {
  const order = await placeOrder(w, shop.slug, "online");
  const { reference } = await w.ok("POST", "/public/order/pay-online", { headers: order.tracking, body: {} });
  await w.db.query("UPDATE orders SET expires_at = now() - interval '1 minute' WHERE collection_code=$1", [order.collectionCode]);
  await sweep(w.db, w.storage);
  assert.equal(await status(w, order.tracking), "expired");
  assert.equal((await hook({ eventId: "late", reference, amountPaisa: 3000, currency: "PKR", status: "success" })).data.result, "late_refund_due");
  assert.equal(await status(w, order.tracking), "refund_due");
  assert.equal(await claim(), null);
});

async function paidOrder() {
  const order = await placeOrder(w, shop.slug);
  const row = await queueOrder(w, shop.owner, order.collectionCode);
  await w.ok("POST", `/shop/orders/${row.id}/cash`, { token: shop.owner, body: { amountPaisa: 3000 } });
  return { ...order, orderId: row.id as string };
}
const loseContact = () => w.db.query("UPDATE print_jobs SET lease_until = now() - interval '1 second' WHERE lease_until IS NOT NULL");

test("agent lost before submitting: safely queued again", async () => {
  await paidOrder();
  const first = await claim();
  await loseContact();
  const second = await claim();
  assert.equal(second.jobId, first.jobId);
  assert.notEqual(second.attemptId, first.attemptId);
  assert.equal((await report(first, "submitting")).status, 409, "the old attempt can no longer act");
  await report(second, "submitting");
  await report(second, "completed");
});

test("agent lost after submitting: a person decides, nothing reprints by itself", async () => {
  const order = await paidOrder();
  const job = await claim();
  await report(job, "submitting");
  await loseContact();
  assert.equal(await claim(), null);
  assert.equal(await status(w, order.tracking), "needs_attention");
  await w.ok("POST", `/shop/jobs/${job.jobId}/resolve`, { token: shop.owner, body: { decision: "reprint" } });
  const again = await claim();
  assert.equal(again.jobId, job.jobId);
  await report(again, "submitting");
  await report(again, "completed");
  assert.equal(await status(w, order.tracking), "completed");
});

test("printer offline: new orders paused, a paid job waits", async () => {
  const order = await paidOrder();
  await w.ok("POST", "/agent/heartbeat", { token: shop.agent, body: { printers: [{ systemName: "Test Laser", health: "paper_out", capabilities: { duplex: true, paper: ["A4"] } }] } });
  assert.equal(await claim(), null);
  assert.equal((await w.ok("GET", `/public/shops/${shop.slug}`)).open, false);
  assert.equal(await status(w, order.tracking), "queued");
  await w.ok("POST", "/agent/heartbeat", { token: shop.agent, body: { printers: [{ systemName: "Test Laser", health: "ready", capabilities: { duplex: true, paper: ["A4"] } }] } });
  await drain();
  assert.equal(await status(w, order.tracking), "completed");
});

test("a paid job nobody could print in time becomes a refund, and money is only 'returned' when recorded", async () => {
  const order = await paidOrder();
  await w.db.query("UPDATE documents SET hold_until = now() - interval '1 minute' WHERE hold_until IS NOT NULL");
  await w.db.query("UPDATE documents SET expires_at = now() - interval '1 minute' WHERE deleted_at IS NULL");
  await sweep(w.db, w.storage);
  assert.equal(await status(w, order.tracking), "refund_due");
  assert.equal(files().length, 0);
  const row = await queueOrder(w, shop.owner, order.collectionCode);
  await w.ok("POST", `/shop/refunds/${row.refund_id}/complete`, { token: shop.owner, body: { reference: "Cash returned" } });
  assert.equal(await status(w, order.tracking), "refunded");
});

test("a customer can report a problem once; only the shop moves money", async () => {
  const order = await paidOrder();
  await drain();
  const tracked = () => w.ok("GET", "/public/order", { headers: order.tracking });
  const report = (message: string) => w.call("POST", "/public/order/problem", { headers: order.tracking, body: { message } });
  assert.equal((await tracked()).canReport, true);
  assert.equal((await report("  ")).status, 400);
  assert.equal((await report("Page 2 is blank")).status, 200);
  assert.equal((await report("again")).status, 409);
  assert.equal((await tracked()).status, "completed");
  const row = await queueOrder(w, shop.owner, order.collectionCode);
  assert.equal(row.problem, "Page 2 is blank");

  const other = await liveShop(w);
  assert.equal((await w.call("POST", `/shop/orders/${row.id}/problem/close`, { token: other.owner })).status, 404);

  await w.ok("POST", `/shop/orders/${row.id}/refund`, { token: shop.owner, body: { reason: "Blank page" } });
  assert.equal((await tracked()).status, "refund_due");
  assert.equal((await tracked()).problem.closed, true);
  assert.equal((await queueOrder(w, shop.owner, order.collectionCode)).problem, null);
});

test("an unpaid order has nothing to report", async () => {
  const order = await placeOrder(w, shop.slug);
  const res = await w.call("POST", "/public/order/problem", { headers: order.tracking, body: { message: "x" } });
  assert.equal(res.status, 409);
});

test("abandoned uploads are deleted by the retention worker", async () => {
  await customer(w, shop.slug);
  assert.ok(files().length > 0);
  await w.db.query("UPDATE documents SET hold_until = now() - interval '1 minute' WHERE hold_until IS NOT NULL");
  await w.db.query("UPDATE documents SET expires_at = now() - interval '1 minute' WHERE deleted_at IS NULL");
  await sweep(w.db, w.storage);
  assert.equal(files().length, 0);
});

test("one shop cannot reach another's orders, files, jobs or printers", async () => {
  const other = await liveShop(w);
  const order = await placeOrder(w, shop.slug);
  const row = await queueOrder(w, shop.owner, order.collectionCode);
  assert.equal((await w.call("POST", `/shop/orders/${row.id}/cash`, { token: other.owner, body: { amountPaisa: 3000 } })).status, 404);
  assert.equal((await w.call("POST", `/shop/printers/${shop.printerId}`, { token: other.owner, body: { enabled: false } })).status, 404);
  assert.equal((await w.call("GET", `/shop/queue?branch=${shop.branchId}`, { token: other.owner })).status, 403);
  await w.ok("POST", `/shop/orders/${row.id}/cash`, { token: shop.owner, body: { amountPaisa: 3000 } });
  assert.equal((await w.ok("POST", "/agent/claim", { token: other.agent, body: {} })).job, null);
  const job = await claim();
  assert.equal((await w.call("GET", `/agent/jobs/${job.jobId}/document?attempt=${job.attemptId}`, { token: other.agent })).status, 409);
  const stranger = await customer(w, other.slug);
  assert.equal((await w.call("GET", `/public/documents/${order.doc.id}/preview`, { headers: stranger.upload })).status, 404);
  await report(job, "submitting");
  await report(job, "completed");
});

test("pairing codes work once; a revoked computer is refused", async () => {
  const spare = await liveShop(w);
  assert.equal((await w.call("POST", "/agent/pair", { body: { code: spare.pairingCode, name: "Again" } })).status, 401);
  const devices = await w.ok("GET", "/shop/devices", { token: spare.owner });
  await w.ok("POST", `/shop/agents/${devices.agents[0].id}/revoke`, { token: spare.owner, body: {} });
  assert.equal((await w.call("POST", "/agent/claim", { token: spare.agent, body: {} })).status, 401);
});

test("plan limits are enforced by the server, and counter staff can't change prices", async () => {
  await w.ok("POST", "/agent/heartbeat", { token: shop.agent, body: { printers: [{ systemName: "Test Laser", health: "ready", capabilities: { duplex: true, paper: ["A4"] } }, { systemName: "Second", health: "ready", capabilities: { paper: ["A4"] } }] } });
  const second = (await w.ok("GET", "/shop/devices", { token: shop.owner })).printers.find((p: any) => p.system_name === "Second");
  assert.equal((await w.call("POST", `/shop/printers/${second.id}`, { token: shop.owner, body: { enabled: true } })).data.code, "plan_limit");
  const staff = { name: "Counter", email: "counter@printly.test", password: "counter-password" };
  await w.ok("POST", "/shop/staff", { token: shop.owner, body: staff });
  assert.equal((await w.call("POST", "/shop/staff", { token: shop.owner, body: { ...staff, email: "two@printly.test" } })).data.code, "plan_limit");
  const counter = (await w.ok("POST", "/auth/login", { body: { ...staff, client: "app" } })).token;
  assert.equal((await w.call("POST", "/shop/rates", { token: counter, body: { rates: [] } })).status, 403);
  assert.equal((await w.call("GET", "/admin/shops", { token: shop.owner })).status, 403);
});

test("the browser cookie is protected against other sites", async () => {
  const res = await w.call("POST", "/auth/login", { body: { email: "admin@printly.test", password: "admin-password" } });
  const cookie = res.headers.get("set-cookie")!;
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  assert.equal(res.data.token, undefined);
  const forged = await w.call("POST", "/admin/shops/00000000-0000-0000-0000-000000000000/decision", { headers: { cookie: cookie.split(";")[0], origin: "https://evil.example" }, body: { decision: "approved" } });
  assert.equal(forged.status, 403);
});

test("the demo payment provider cannot be switched on in production", async () => {
  const { demoPaymentsOn } = await import("../src/server/config.ts");
  const env = process.env as Record<string, string | undefined>;
  env.NODE_ENV = "production";
  try {
    assert.equal(demoPaymentsOn(), false);
  } finally {
    delete env.NODE_ENV;
  }
});
