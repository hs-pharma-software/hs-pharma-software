/** Distributor purchases from the Android app. The website's own store
 * (lib/dist/store.ts) runs here, every statement through the same policy check
 * and business / branch rewrite as the website's (checkStatements), and a save
 * is one transaction whose document id is chosen by the phone: sending the same
 * purchase again (a retry after a lost answer) returns the first one. */
import { randomUUID } from "node:crypto";
import { createDistStore, DistError, type DistDb, type DistContext } from "../lib/dist/store.ts";
import { callContext } from "../offline/calls.ts";
import { checkStatements, HttpError } from "./db";
import { BUSINESS_TIMEZONE, type Sql } from "./subSupers";
import type { Caller } from "./sqlPolicy";
import type { Schema, Scope } from "./tenantScope";

export interface DistEnv {
  sql: Sql;
  caller: Caller;
  schema: { names: Set<string>; schema: Schema };
  branch?: Scope["branch"];
}

export type Execute = Pick<Sql, "execute">;
const arg = (v: unknown) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v);
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function contextOf(env: DistEnv): Promise<DistContext> {
  const c = env.caller;
  if (!c.tenantId) throw new HttpError(403, "This login is not attached to a business.");
  if (c.businessType !== "distributor") throw new HttpError(403, "This account is not a Wholesaler / Distributor.");
  if (c.role !== "owner" && c.role !== "staff") throw new HttpError(403, "This login cannot use the distributor screens.");
  const u = (await env.sql.execute(`SELECT username, display_name FROM users WHERE id = ? AND tenant_id = ?`, [c.userId, c.tenantId])).rows[0];
  return callContext({
    tenantId: c.tenantId, businessType: c.businessType, userId: c.userId, userName: String(u?.display_name || u?.username || ""),
    role: c.role, tenantDenied: c.tenantDeniedActions ?? [], userDenied: c.actions ?? [],
  });
}

/** The day it is for the business: documents are dated by it, not by the server's UTC clock. */
const businessDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

export function storeOver(env: DistEnv, x: Execute, ctx: DistContext, newId: () => string) {
  const run = (q: string, p: unknown[]) => {
    const [checked] = checkStatements(env.caller, [{ sql: q, args: p }], env.schema.names, env.schema.schema, env.branch);
    return x.execute(checked.sql, p.map(arg));
  };
  const db: DistDb = {
    select: async <T,>(q: string, p: unknown[] = []) => (await run(q, p)).rows as T[],
    execute: async (q, p = []) => ({ changes: (await run(q, p)).rowsAffected }),
    outbox: async () => undefined,
    newId,
    now: () => new Date(),
    today: businessDay,
  };
  return createDistStore(db, () => ctx);
}

/** A store refusal as the answer the app shows. */
export async function answered<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (!(e instanceof DistError)) throw e;
    const status = { UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, INVALID: 400, CONFLICT: 409, SETUP: 409 }[e.code];
    throw new HttpError(status, e.message);
  }
}

/** Everything the phone needs to enter a purchase, also kept on it for use without internet. */
export function distCatalog(env: DistEnv) {
  return answered(async () => {
    const store = storeOver(env, env.sql, await contextOf(env), randomUUID);
    const { perms } = await store.myPerms();
    const [companies, products] = await Promise.all([store.listCompanies(), store.listProducts()]);
    return {
      can: Object.fromEntries(["purchases.create", "purchases.edit_price", "purchases.discount", "purchases.edit_tax", "payments.receive", "catalog.manage"].map((p) => [p, perms.includes(p)])),
      companies: companies.map((c) => ({ id: c.id, name: c.name, code: c.code })),
      products: products.map((p) => ({ id: p.id, code: p.code, barcode: p.barcode, name: p.name, company: p.company_name, unit: p.unit, packSize: p.pack_size, cost: p.cost, stock: p.stock })),
    };
  });
}

type PurchaseInput = Parameters<ReturnType<typeof createDistStore>["createPurchase"]>[0];

function checkInput(raw: unknown): PurchaseInput {
  const i = raw as PurchaseInput | null;
  if (!i || typeof i.supplierId !== "string" || !i.supplierId) throw new HttpError(400, "Choose the company (supplier).");
  if (!Array.isArray(i.lines) || !i.lines.length) throw new HttpError(400, "Add at least one product.");
  if (i.lines.length > 300) throw new HttpError(400, "At most 300 lines in one purchase.");
  if (i.date && !/^\d{4}-\d{2}-\d{2}$/.test(i.date)) throw new HttpError(400, "The date is not valid.");
  return i;
}

export function distPurchasePreview(env: DistEnv, raw: unknown) {
  return answered(async () => storeOver(env, env.sql, await contextOf(env), randomUUID).previewPurchase(checkInput(raw)));
}

export function distPurchaseCreate(env: DistEnv, clientId: unknown, raw: unknown) {
  return answered(async () => {
    if (typeof clientId !== "string" || !UUID.test(clientId)) throw new HttpError(400, "The purchase has no id. Update the app.");
    const input = checkInput(raw);
    const ctx = await contextOf(env);
    if (!env.sql.transaction) throw new HttpError(500, "This database cannot save a purchase safely.");
    const found = async (x: Execute) => {
      const d = (await x.execute(`SELECT tenant_id, doc_type, doc_no, total, balance FROM dist_docs WHERE id = ?`, [clientId])).rows[0];
      if (!d) return null;
      if (String(d.tenant_id) !== env.caller.tenantId || d.doc_type !== "purchase") throw new HttpError(409, "This purchase id is already used.");
      return { id: clientId, no: Number(d.doc_no), total: Number(d.total), balance: Number(d.balance), repeated: true };
    };
    return env.sql.transaction(async (x) => {
      const before = await found(x);
      if (before) return before;
      // The document is the first record a purchase makes, so it takes the phone's id.
      let first = true;
      const store = storeOver(env, x, ctx, () => {
        if (!first) return randomUUID();
        first = false;
        return clientId;
      });
      const { doc } = await store.createPurchase(input);
      if (doc.id !== clientId) throw new HttpError(500, "The purchase could not be saved safely. Nothing was changed.");
      return { id: doc.id, no: Number(doc.doc_no), total: Number(doc.total), balance: Number(doc.balance), repeated: false };
    });
  });
}

/** On duty: the salesman's own state, and for owners (or staff allowed to see
 * locations) where the team is and who has been standing still. */
export function distDuty(env: DistEnv) {
  return answered(async () => {
    const store = storeOver(env, env.sql, await contextOf(env), randomUUID);
    const me = await store.me();
    const watch = await store.can("locations.view");
    const own = me ? await store.salesmanLocation(me.id) : null;
    const team = watch ? await store.liveMap() : [];
    return {
      salesman: me ? { id: me.id, name: me.name, active: Boolean(me.is_active), onDuty: own!.session != null, lastAt: own!.point?.recorded_at ?? null } : null,
      team: team.map((t) => ({ id: t.salesman.id, name: t.salesman.name, state: t.state, lat: t.point?.lat ?? null, lng: t.point?.lng ?? null, accuracy: t.point?.accuracy ?? null, lastAt: t.point?.recorded_at ?? null })),
      alerts: watch ? await store.stationaryAlerts(30) : null,
    };
  });
}

/** Go on / off duty, or hand over readings. Each is safe to send again. */
export function distDutyEvent(env: DistEnv, action: "start" | "stop" | "points", points: unknown) {
  return answered(async () => {
    const ctx = await contextOf(env);
    return env.sql.transaction!(async (x) => {
      const store = storeOver(env, x, ctx, randomUUID);
      if (action === "start") await store.startSharing("MAVIN Business for Android");
      else if (action === "stop") await store.stopSharing();
      else return store.reportDuty(points as Parameters<typeof store.reportDuty>[0]);
      return { accepted: 0, alerts: [] };
    });
  });
}

/** An unknown barcode scanned: it is put on a product that has none, by a login that manages the catalogue. */
export function distLinkBarcode(env: DistEnv, productId: unknown, barcode: unknown) {
  return answered(async () => {
    const code = typeof barcode === "string" ? barcode.trim() : "";
    if (typeof productId !== "string" || !productId || !code || code.length > 64) throw new HttpError(400, "Choose a product and a barcode.");
    const ctx = await contextOf(env);
    const store = storeOver(env, env.sql, ctx, randomUUID);
    const p = await store.getProduct(productId);
    if (p.barcode && p.barcode !== code) throw new HttpError(409, `${p.name} already has the barcode ${p.barcode}. Change it on the Catalog page.`);
    const saved = await store.saveProduct({ ...p, barcode: code });
    return { id: saved.id, barcode: saved.barcode };
  });
}
