import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { handle } from "../src/server/api.ts";
import { ensureAdmin } from "../src/server/auth.ts";
import { openDb } from "../src/server/db.ts";
import { localStorage } from "../src/server/storage.ts";

export async function world() {
  const db = await openDb("memory://");
  const storageDir = mkdtempSync(join(tmpdir(), "printly-test-"));
  const storage = localStorage(storageDir);
  const deps = { db, storage };

  /** Calls the API the way a browser, phone or agent would. */
  async function call(method: string, path: string, opts: { body?: unknown; raw?: Uint8Array; headers?: Record<string, string>; token?: string } = {}) {
    const headers: Record<string, string> = { ...opts.headers };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    let body: BodyInit | undefined;
    if (opts.raw) body = new Uint8Array(opts.raw);
    else if (opts.body !== undefined) {
      headers["content-type"] = "application/json";
      body = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    }
    const res = await handle(new Request(`http://printly.test/api${path}`, { method, headers, body }), deps);
    const type = res.headers.get("content-type") ?? "";
    const data: any = type.includes("json") ? await res.json() : new Uint8Array(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  }
  async function ok(method: string, path: string, opts?: Parameters<typeof call>[2]) {
    const res = await call(method, path, opts);
    assert.equal(res.status, 200, `${method} ${path} → ${res.status} ${JSON.stringify(res.data)}`);
    return res.data;
  }
  await ensureAdmin(db, "admin@printly.test", "admin-password");
  const admin = (await ok("POST", "/auth/login", { body: { email: "admin@printly.test", password: "admin-password", client: "app" } })).token as string;
  return { db, storage, storageDir, call, ok, admin };
}

export type World = Awaited<ReturnType<typeof world>>;

export const PRINTER = { systemName: "Test Laser", health: "ready", capabilities: { colour: false, duplex: true, paper: ["A4", "Legal"] } };

let shops = 0;
/** A shop that has been through every gate, with a paired computer and one printer switched on. */
export async function liveShop(w: World, { planId = "starter", printer = PRINTER } = {}) {
  const n = ++shops;
  const reg = await w.ok("POST", "/auth/signup", {
    headers: { "x-forwarded-for": `10.0.0.${n}` },
    body: { shopName: `Campus Copy ${n}`, ownerName: "Owner", email: `owner${n}@printly.test`, password: "owner-password", phone: "03001234567", city: "Lahore", address: "Main Road", planId },
  });
  const owner = (await w.ok("POST", "/auth/login", { body: { email: `owner${n}@printly.test`, password: "owner-password", client: "app" } })).token as string;
  const shops_ = await w.ok("GET", "/admin/shops", { token: w.admin });
  const row = shops_.find((s: any) => s.id === reg.tenantId);
  await w.ok("POST", `/admin/shops/${reg.tenantId}/decision`, { token: w.admin, body: { decision: "approved" } });
  await w.ok("POST", `/admin/invoices/${row.invoice_id}/paid`, { token: w.admin, body: { reference: "BANK-1" } });
  await w.ok("POST", "/shop/rates", {
    token: owner,
    body: { rates: [{ paper: "A4", colour: false, duplex: false, perPagePaisa: 1000 }, { paper: "A4", colour: false, duplex: true, perPagePaisa: 800 }, { paper: "A4", colour: true, duplex: false, perPagePaisa: 4000 }] },
  });
  const { code } = await w.ok("POST", "/shop/pairing-code", { token: owner, body: {} });
  const agent = (await w.ok("POST", "/agent/pair", { headers: { "x-forwarded-for": `10.1.0.${n}` }, body: { code, name: "Counter PC" } })).token as string;
  await w.ok("POST", "/agent/heartbeat", { token: agent, body: { version: "0.1.0", printers: [printer] } });
  const devices = await w.ok("GET", "/shop/devices", { token: owner });
  await w.ok("POST", `/shop/printers/${devices.printers[0].id}`, { token: owner, body: { enabled: true } });
  return { ...reg, owner, agent, pairingCode: code, printerId: devices.printers[0].id as string };
}

export async function pdfOf(pages: number) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([595, 842]).drawText(`Page ${i + 1}`, { x: 50, y: 780 });
  return new Uint8Array(await doc.save());
}

/** A customer who has uploaded one PDF. */
export async function customer(w: World, slug: string, pages = 3) {
  const { token } = await w.ok("POST", `/public/shops/${slug}/sessions`);
  const upload = { "x-upload-token": token };
  const doc = await w.ok("POST", "/public/documents", { headers: { ...upload, "x-file-name": "notes.pdf" }, raw: await pdfOf(pages) });
  return { upload, doc };
}

export const options = (extra: Record<string, unknown> = {}) => ({ paper: "A4", colour: false, duplex: "none", copies: 1, pages: "all", ...extra });

export async function placeOrder(w: World, slug: string, payMethod = "cash", extra: Record<string, unknown> = {}, pages = 3) {
  const c = await customer(w, slug, pages);
  const items = [{ documentId: c.doc.id, options: options(extra) }];
  const { totalPaisa } = await w.ok("POST", "/public/quote", { headers: c.upload, body: { items } });
  const order = await w.ok("POST", "/public/orders", { headers: c.upload, body: { items, payMethod, expectedTotalPaisa: totalPaisa } });
  const tracking = { "x-tracking-token": order.trackingToken as string };
  return { ...c, ...order, items, tracking };
}

export const status = async (w: World, tracking: Record<string, string>) => (await w.ok("GET", "/public/order", { headers: tracking })).status as string;

export async function queueOrder(w: World, owner: string, code: string) {
  const queue = await w.ok("GET", "/shop/queue", { token: owner });
  return queue.find((o: any) => o.collection_code === code);
}
