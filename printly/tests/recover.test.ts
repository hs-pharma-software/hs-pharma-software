import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { customer, liveShop, options, world } from "./helpers.ts";
import type { World } from "./helpers.ts";
import { deleteIfDone } from "../src/server/printing.ts";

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

test("a printed file is deleted at once and can't be brought back", async () => {
  const p = await printed(false);
  assert.ok((await w.db.query("SELECT deleted_at FROM documents WHERE id=$1", [p.doc]))[0].deleted_at);
  assert.equal((await w.ok("GET", "/admin/recoverable", { token: w.admin })).length, 0);
  assert.equal((await w.call("POST", `/admin/jobs/${p.job}/recover`, { token: w.admin })).status, 409);
});

test("a customer who asked to delete after printing gets the same", async () => {
  const p = await printed(true);
  assert.ok((await w.db.query("SELECT deleted_at FROM documents WHERE id=$1", [p.doc]))[0].deleted_at);
  assert.equal((await w.call("POST", `/admin/jobs/${p.job}/recover`, { token: w.admin })).status, 409);
});
