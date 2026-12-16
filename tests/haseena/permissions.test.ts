/** Every new lookup, run as limited staff of every business type, with each
 * statement checked by the server's own rules: a screen a login can open must
 * not ask for anything the server refuses that login. */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { setTestDb } from "../shims/db.ts";
import { analyzeSql, authorize, type Caller } from "@/server/sqlPolicy";
import { useAuthStore, type SessionTenant } from "@/store/authStore";
import { BUSINESS_TYPES } from "@/config/businessTypes";
import { visibleNavFor } from "@/config/navFilter";
import type { NavChild } from "@/config/nav";
import { canOpen, searchRecords } from "@/lib/haseena/search";
import { loadBriefing } from "@/lib/haseena/briefing";
import { receivables, REMINDER_PAGE } from "@/lib/haseena/money";
import { keepsStock, REORDER_PAGE, stockUsage } from "@/lib/haseena/supply";
import { DEFAULT_RULES, hasLoyalty, members } from "@/lib/haseena/loyalty";
import { expiringStock, figures, findRecords, moneyOwed, stockNeeds, topItems } from "@/lib/haseena/insights";
import { familyOf } from "@/lib/haseena/family";

/** Statements the app asked for since the last look. */
let asked: string[] = [];
let known: Set<string>;

before(() => {
  const db = fullSchemaDb();
  known = new Set((db.prepare(`SELECT name FROM sqlite_master WHERE type IN ('table', 'view')`).all() as { name: string }[]).map((r) => r.name.toLowerCase()));
  const prepare = db.prepare.bind(db);
  (db as unknown as { prepare: (sql: string) => unknown }).prepare = (sql: string) => { asked.push(sql); return prepare(sql); };
  setTestDb(db);
});

/** The section keys a business type's menu offers, groups and their pages. */
function keysOf(typeId: string): string[] {
  const keys = new Set<string>();
  const walk = (children: NavChild[]) => children.forEach((c) => { if (c.moduleKey) keys.add(c.moduleKey); if (c.children) walk(c.children); });
  for (const item of visibleNavFor(typeId, null, null)) { keys.add(item.moduleKey); walk(item.children ?? []); }
  return [...keys];
}

const FROM = "2027-01-01", TO = "2027-01-31";

for (const type of BUSINESS_TYPES) {
  test(`${type.id}: staff with limited sections are never refused by the server`, async () => {
    const all = keysOf(type.id);
    // One section at a time, everything but purchasing, and everything.
    const logins = [...all.map((k) => [k]), all.filter((k) => !/purchase/.test(k)), all];
    const refused = new Set<string>();
    for (const permissions of logins) {
      const tenant: SessionTenant = {
        id: "t1", name: "T", subscriptionStatus: "active", subscriptionExpiresAt: null, allowedModules: [...new Set([...type.defaultModules, ...all])],
        maxStaffLogins: 5, maxInvoicesPerMonth: null, mrpDiscountPct: 0, sourceTenantId: null, businessType: type.id,
      };
      useAuthStore.setState({ currentUser: { id: "s1", username: "s", displayName: "S", role: "staff", tenantId: "t1", permissions, deniedActions: [] }, currentTenant: tenant });
      const caller: Caller = { userId: "s1", role: "staff", tenantId: "t1", permissions, businessType: type.id, actions: [] };
      const family = familyOf(type.id);

      // Each as the screens call it: only where the login can open the page.
      const work: [string, () => Promise<unknown>][] = [
        ["search", () => searchRecords("sample 12")],
        ["briefing", async () => assert.equal((await loadBriefing(type.id, TO)).failed, false, `briefing failed for ${permissions.join()}`)],
        ["assistant figures", () => figures(type.id, FROM, TO)],
        ["assistant top items", () => topItems(type.id, FROM, TO, "amount")],
        ["assistant profit", () => topItems(type.id, FROM, TO, "profit")],
        ["assistant owed", () => moneyOwed(type.id)],
        ["assistant stock", () => stockNeeds(type.id, "7")],
        ["assistant expiry", () => expiringStock(type.id, "90")],
        ["assistant find", () => findRecords("sample")],
      ];
      if (canOpen(REMINDER_PAGE[family])) work.push(["reminders", () => receivables(type.id, TO)]);
      if (keepsStock(type.id) && canOpen(REORDER_PAGE[family]!)) work.push(["reorder", () => stockUsage(type.id, TO)]);
      if (hasLoyalty(type.id) && (canOpen("/invoices") || canOpen("/customers/loyalty"))) work.push(["loyalty", () => members(type.id, { ...DEFAULT_RULES, on: true })]);

      for (const [name, run] of work) {
        asked = [];
        await run();
        for (const sql of asked) {
          const decision = authorize(analyzeSql(sql), caller, known);
          if (!decision.ok) refused.add(`${name} with [${permissions.length > 3 ? `${permissions.length} sections` : permissions.join()}]: ${decision.reason}`);
        }
      }
    }
    assert.deepEqual([...refused], []);
  });
}
