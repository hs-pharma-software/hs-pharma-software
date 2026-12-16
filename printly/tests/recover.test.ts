import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { customer, liveShop, options, world } from "./helpers.ts";
import type { World } from "./helpers.ts";
import { deleteIfDone, sweep } from "../src/server/printing.ts";

let w: World;
let shop: Awaited<ReturnType<typeof liveShop>>;
before(async () => {
  w = await world();
  shop = await liveShop(w);
});
after(async () => w.db.close?.());

async function printed(deleteAfterPrint: boolean) {
  const c = await customer(w, shop.slug);
  const items = [{ documentId: c.doc.id, options: options() }];
  const { totalPaisa } = await w.ok("POST", "/public/quote", { headers: c.upload, body: { items } });
  await w.ok("POST", "/public/orders", { headers: c.upload, body: { items, payMethod: "cash", expectedTotalPaisa: totalPaisa, deleteAfterPrint } });
  await w.db.query("UPDATE print_jobs SET state='completed', finished_at=now() WHERE document_id=$1", [c.doc.id]);
  await deleteIfDone(w.db, w.storage, c.doc.id);
  const [job] = await w.db.query("SELECT id FROM print_jobs WHERE document_id=$1", [c.doc.id]);
  return { doc: c.doc.id as string, job: job.id as string };
}

test("a printed file is held for an hour and Super Admin can bring it back for the shop", async () => {
  const p = await printed(false);
  const [held] = await w.db.query("SELECT deleted_at, hold_until FROM documents WHERE id=$1", [p.doc]);
  assert.ok(!held.deleted_at && held.hold_until);
  const list = await w.ok("GET", "/admin/recoverable", { token: w.admin });
  const mine = list.find((r: any) => r.id === p.job);
  assert.ok(mine);
  assert.equal(JSON.stringify(mine).includes("notes.pdf"), false, "the file name is never shown");
  // Shop staff can't see or fetch it while it is held, and can't bring it back themselves.
  assert.equal((await w.call("GET", `/shop/jobs/${p.job}/file`, { token: shop.owner })).status, 404);
  assert.equal((await w.call("POST", `/admin/jobs/${p.job}/recover`, { token: shop.owner })).status, 403);
  await w.ok("POST", `/admin/jobs/${p.job}/recover`, { token: w.admin });
  const [back] = await w.db.query("SELECT state FROM print_jobs WHERE id=$1", [p.job]);
  assert.equal(back.state, "queued");
  await sweep(w.db, w.storage);
  assert.ok(!(await w.db.query("SELECT deleted_at FROM documents WHERE id=$1", [p.doc]))[0].deleted_at, "not deleted once brought back");
});

test("after the hour the file is deleted and can't be brought back", async () => {
  const p = await printed(false);
  await w.db.query("UPDATE documents SET hold_until = now() - interval '1 minute' WHERE id=$1", [p.doc]);
  await sweep(w.db, w.storage);
  assert.ok((await w.db.query("SELECT deleted_at FROM documents WHERE id=$1", [p.doc]))[0].deleted_at);
  assert.equal((await w.call("POST", `/admin/jobs/${p.job}/recover`, { token: w.admin })).status, 409);
});

test("a customer who asked to delete after printing gets no hour and no recovery", async () => {
  const p = await printed(true);
  assert.ok((await w.db.query("SELECT deleted_at FROM documents WHERE id=$1", [p.doc]))[0].deleted_at);
  assert.equal((await w.call("POST", `/admin/jobs/${p.job}/recover`, { token: w.admin })).status, 409);
});
