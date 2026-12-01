/** MAVIN for Windows 0.4.0: the Super Admin screens' saved answers (offline),
 * and which copy answers a read. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ADMIN_READS, AdminCache, adminPrefetch, adminReadKey, CACHE_ENTRIES } from "../../desktop/src/core/adminCache.ts";
import { CATALOGUE_STALE_MS, CATALOGUE_SYNC_MS, answerFromCopy, pageMayCall, salesCopyNewer } from "../../desktop/src/core/syncPolicy.ts";

const key = (path: string, body: unknown) => adminReadKey(path, JSON.stringify(body));

test("only reads are saved: a change is never answered from this computer", () => {
  assert.ok(key("/api/queries/", { action: "list", filter: "all", q: "" }));
  assert.equal(key("/api/queries/", { action: "list", q: "", filter: "all" }), key("/api/queries", { filter: "all", action: "list", q: "" }), "field order and the last slash do not matter");
  assert.notEqual(key("/api/queries/", { action: "list", filter: "unread", q: "" }), key("/api/queries/", { action: "list", filter: "all", q: "" }), "another question, another answer");
  const writes: [string, string[]][] = [
    // Billing has its own copy (core/adminBilling.ts): nothing of it is saved here.
    ["/api/billing/", ["overview", "invoices", "saveSettings", "create", "bulkCreate", "pay", "reversePayment", "cancel", "reminder"]],
    ["/api/queries/", ["open", "saveDemoLogins", "demoLogins"]],
    ["/api/payments/", ["save", "test", "enable", "recheck", "refund", "completeRefund", "requestAccess", "decide", "subscriptionPay"]],
    ["/api/sub-supers/owner/", ["activate", "createDistributor", "updateDistributor", "setStatus", "setApps", "reject", "return", "startReview", "verifyPayment", "distributorLink", "customerLink"]],
    ["/api/offline-licenses/", ["issue"]],
    ["/api/catalog/prices/", ["decide", "publish", "propose", "packing", "answer"]],
    ["/api/catalog/duplicates/", ["merge", "merge-many", "strength-apply", "dismiss"]],
    ["/api/pra/", ["save_account", "access", "save_pos", "decide_pos", "live", "save_rule", "decide_rule", "assign_rule", "approve_templates", "save_case", "submit"]],
    ["/api/fbr/", ["submit", "tokens", "clear_sales", "egress"]],
    ["/api/mail/admin/", ["send", "sync", "flags", "createMailbox", "removeMailbox"]],
    ["/api/seo/admin/", ["updateJob", "runNow", "killSwitch", "decide", "createDraft", "openPullRequest", "generateReport"]],
    ["/api/eprocurement/admin/", ["setPassword", "saveCategory", "deleteCategory", "setAllowed", "approve", "categoryActive"]],
  ];
  for (const [path, actions] of writes) for (const action of actions) assert.equal(key(path, { action }), null, `${path} ${action}`);
  assert.equal(key("/api/db/", { statements: [] }), null);
  assert.equal(key("/api/auth/login/", { action: "list" }), null);
  assert.equal(adminReadKey("/api/queries/", "not json"), null);
  for (const [path, body] of adminPrefetch(2026)) assert.ok(key(path, body), `prefetch is a read: ${path} ${String(body.action)}`);
  assert.deepEqual(Object.keys(ADMIN_READS).filter((p) => !adminPrefetch(2026).some(([x]) => x === p)), ["/api/catalog/duplicates/"], "every screen but the heavy duplicate lists is fetched ahead");
});

test("the page reaches every screen's address, never the offline device's own", () => {
  for (const [path] of adminPrefetch(2026)) assert.ok(pageMayCall(path), path);
  assert.ok(pageMayCall("/api/offline-licenses/"), "Offline Tenants");
  assert.ok(pageMayCall("/api/db/?x=1"));
  for (const path of ["/api/offline/", "/api/offline", "/api/offline?a=1", "/api/queries/../offline/", "/api/queries/%2e%2e/offline/", "/api/../x", "https://example.com/api/", "//example.com/api/"]) {
    assert.equal(pageMayCall(path), false, path);
  }
});

test("saved answers are encrypted, read back, and kept within a limit", () => {
  const dir = mkdtempSync(join(tmpdir(), "mavin-admin-"));
  const cache = new AdminCache(dir, { encrypt: (t) => Buffer.from(t, "utf8").map((b) => b ^ 0x5a) as Buffer, decrypt: (d) => Buffer.from(d.map((b) => b ^ 0x5a)).toString("utf8") });
  cache.save("a", '{"result":["secret mail"]}', "2026-11-30T10:00:00.000Z");
  assert.deepEqual(cache.load("a"), { at: "2026-11-30T10:00:00.000Z", body: '{"result":["secret mail"]}' });
  assert.equal(cache.load("b"), null);
  assert.ok(!readFileSync(join(dir, "a.bin")).toString("utf8").includes("secret"), "never kept as plain text");
  for (let i = 0; i < CACHE_ENTRIES + 5; i++) cache.save(`k${i}`, "{}");
  assert.equal(readdirSync(dir).length, CACHE_ENTRIES);
  rmSync(dir, { recursive: true, force: true });
});

test("a copy hours behind no longer answers catalogue screens; the newer sales copy answers products offline", () => {
  const now = Date.parse("2026-11-30T18:00:00.000Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const read = (catalogueAt: string | null, catalogueOnly = true) => answerFromCopy({ savedNotYetCopied: false, catalogueOnly, caughtUpFrom: 0, now, catalogueAt });
  assert.equal(read(ago(CATALOGUE_SYNC_MS)), true, "waiting for its next turn");
  assert.equal(read(ago(CATALOGUE_STALE_MS + 1)), false, "switched off, or used by another login: catch up first");
  assert.equal(read(null), false);
  assert.equal(read(ago(60_000), false), false, "stock needs a copy that just caught up");
  assert.equal(answerFromCopy({ savedNotYetCopied: false, catalogueOnly: false, caughtUpFrom: now - 1000, now }), true);
  assert.equal(salesCopyNewer(ago(0), ago(CATALOGUE_SYNC_MS + 60_000)), true);
  assert.equal(salesCopyNewer(ago(0), ago(60_000)), false);
  assert.equal(salesCopyNewer(ago(0), null), true);
  assert.equal(salesCopyNewer(null, ago(0)), false);
});
