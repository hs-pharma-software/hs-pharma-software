/** The restaurant's daily work from the Android app: tables, orders, kitchen,
 * bills and refunds. The website's own store (lib/restaurant/store.ts) runs
 * here, every statement through the same policy check and business / branch
 * rewrite as the website's. Writes are one transaction each, and what they
 * create takes the id the phone chose, so sending one again changes nothing. */
import { randomUUID } from "node:crypto";
import { createRestaurantStore, RestError, REST_SETTINGS, type OrderItemRow, type OrderRow, type RestContext, type RestDb, type RestaurantStore } from "../lib/restaurant/store.ts";
import { tableDisplayStatus, toPaisa, toRupees, type KitchenStatus, type PayMethod, type TableStatus } from "../lib/restaurant/engine.ts";
import { praVerifyUrl } from "../lib/restaurant/praModel.ts";
import { callContext } from "../offline/calls.ts";
import { checkStatements, HttpError } from "./db";
import * as pra from "./pra/service";
import { BUSINESS_TIMEZONE, type Sql } from "./subSupers";
import type { Caller } from "./sqlPolicy";
import type { Schema, Scope } from "./tenantScope";

export interface RestEnv {
  sql: Sql;
  caller: Caller;
  schema: { names: Set<string>; schema: Schema };
  branch?: Scope["branch"];
}

type Execute = Pick<Sql, "execute">;
const arg = (v: unknown) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function contextOf(env: RestEnv): Promise<RestContext> {
  const c = env.caller;
  if (!c.tenantId) throw new HttpError(403, "This login is not attached to a business.");
  if (c.businessType !== "restaurant") throw new HttpError(403, "This account is not a restaurant.");
  if (c.role !== "owner" && c.role !== "staff") throw new HttpError(403, "This login cannot use the restaurant screens.");
  const u = (await env.sql.execute(`SELECT username, display_name FROM users WHERE id = ? AND tenant_id = ?`, [c.userId, c.tenantId])).rows[0];
  return callContext({
    tenantId: c.tenantId, businessType: c.businessType, userId: c.userId, userName: String(u?.display_name || u?.username || ""),
    role: c.role, tenantDenied: c.tenantDeniedActions ?? [], userDenied: c.actions ?? [],
  });
}

/** The server's clock is UTC; offers and deals follow the business's days and hours. */
const wall = () => new Date(new Date().toLocaleString("en-US", { timeZone: BUSINESS_TIMEZONE }));

export function storeOver(env: RestEnv, x: Execute, ctx: RestContext, newId: () => string = randomUUID) {
  const run = (q: string, p: unknown[]) => {
    const [checked] = checkStatements(env.caller, [{ sql: q, args: p }], env.schema.names, env.schema.schema, env.branch);
    return x.execute(checked.sql, p.map(arg));
  };
  const db: RestDb = {
    select: async <T,>(q: string, p: unknown[] = []) => (await run(q, p)).rows as T[],
    execute: async (q, p = []) => ({ changes: (await run(q, p)).rowsAffected }),
    outbox: async () => undefined,
    newId,
    now: () => new Date(),
    wall,
  };
  return createRestaurantStore(db, () => ctx);
}

/** The first record made takes the phone's id. */
const firstId = (id: string) => {
  let first = true;
  return () => {
    if (!first) return randomUUID();
    first = false;
    return id;
  };
};

async function answered<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (!(e instanceof RestError)) throw e;
    const status = { UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, INVALID: 400, CONFLICT: 409 }[e.code];
    throw new HttpError(status, e.message);
  }
}

const read = <T>(env: RestEnv, work: (store: RestaurantStore, ctx: RestContext) => Promise<T>) =>
  answered(async () => {
    const ctx = await contextOf(env);
    return work(storeOver(env, env.sql, ctx), ctx);
  });

const write = <T>(env: RestEnv, work: (store: RestaurantStore, x: Execute, ctx: RestContext) => Promise<T>) =>
  answered(async () => {
    const ctx = await contextOf(env);
    if (!env.sql.transaction) throw new HttpError(500, "This database cannot save safely.");
    return env.sql.transaction((x) => work(storeOver(env, x, ctx), x, ctx));
  });

const text = (v: unknown, what: string) => {
  if (typeof v !== "string" || !v || v.length > 100) throw new HttpError(400, `${what} is missing.`);
  return v;
};
const newClientId = (v: unknown) => {
  if (typeof v !== "string" || !UUID.test(v)) throw new HttpError(400, "The request has no id. Update the app.");
  return v;
};
const ids = (v: unknown) => {
  if (!Array.isArray(v) || !v.length || v.length > 300) throw new HttpError(400, "Choose the dishes.");
  return v.map((x) => text(x, "A dish"));
};
const list = <T>(v: string | null | undefined): T[] => {
  try {
    const parsed = JSON.parse(v || "[]");
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

const can = (ctx: RestContext) =>
  Object.fromEntries((["order", "discount", "void", "refund"] as const).map((a) => [a, !ctx.deniedActions.includes(`rest.${a}`)]));

// ── Floor, menu, one order ────────────────────────────────────────────

export const floor = (env: RestEnv) =>
  read(env, async (store, ctx) => {
    const [tables, open, queue, tax] = [await store.listTables(), await store.listOpenOrders(), await store.kitchenQueue(), await store.settings.tax()];
    const seated = new Set(tables.map((t) => t.current_order_id).filter(Boolean));
    return {
      can: can(ctx),
      taxConfigured: tax.configured,
      tables: tables.map((t) => ({
        id: t.id, name: t.name, area: t.area || "Main Hall", capacity: t.capacity,
        status: tableDisplayStatus(t.status as TableStatus, queue.filter((q) => q.order_id === t.current_order_id).map((q) => ({ kitchen_status: q.kitchen_status as KitchenStatus }))),
        orderId: t.current_order_id, orderNo: t.current_order_id ? t.order_no : null, openedAt: t.current_order_id ? t.opened_at : null,
      })),
      // Takeaway, delivery and split bills: open orders no table points at.
      others: open.filter((o) => !seated.has(o.id)).map((o) => ({ id: o.id, no: o.order_no, type: o.order_type, table: o.table_name, status: o.status, openedAt: o.opened_at, customer: o.customer_name })),
    };
  });

export const menu = (env: RestEnv) =>
  read(env, async (store) => {
    const [categories, items, deals] = [await store.listCategories(), await store.listMenuItems(), await store.listDeals(false)];
    return {
      categories: categories.map((c) => ({ id: c.id, name: c.name })),
      items: items.map((m) => ({
        id: m.id, code: m.code, name: m.name, categoryId: m.category_id, price: m.price, takeawayPrice: m.takeaway_price,
        variants: m.variants, modifiers: m.modifiers,
      })),
      deals: deals.map((d) => ({ id: d.id, code: d.code, name: d.name, price: d.price })),
    };
  });

const line = (i: OrderItemRow, items: OrderItemRow[]) => ({
  id: i.id, name: i.name, qty: i.qty, price: i.unit_price, total: i.line_total, status: i.kitchen_status, kotNo: i.kot_no,
  modifiers: list<string>(i.modifiers), notes: i.notes, cancelReason: i.cancel_reason, refunded: Boolean(i.refunded),
  /** What a refund of this line gives back. */
  refundable: toRupees(toPaisa(i.line_total) - toPaisa(i.line_discount) + toPaisa(i.line_tax)),
  parts: items.filter((c) => c.parent_item_id === i.id).map((c) => ({ name: c.name, qty: c.qty, status: c.kitchen_status })),
});

async function orderView(store: RestaurantStore, id: string, ctx: RestContext) {
  const { order, items } = await store.getOrder(id);
  const table = order.table_id ? (await store.listTables(true)).find((t) => t.id === order.table_id)?.name ?? null : null;
  const lines = items.filter((i) => !i.parent_item_id).map((i) => line(i, items));
  return {
    can: can(ctx),
    order: {
      id: order.id, no: order.order_no, type: order.order_type, tableId: order.table_id, table, status: order.status,
      paymentStatus: order.payment_status, paid: order.paid, total: order.total, invoiceNo: order.invoice_no,
      openedAt: order.opened_at, customerName: order.customer_name, customerPhone: order.customer_phone,
    },
    lines,
    running: toRupees(lines.filter((l) => l.status !== "cancelled").reduce((s, l) => s + toPaisa(l.total), 0)),
  };
}

export const order = (env: RestEnv, id: unknown) => read(env, (store, ctx) => orderView(store, text(id, "The order"), ctx));

// ── Taking the order ──────────────────────────────────────────────────

interface NewLine { id: string; menuItemId?: string; dealId?: string; variant?: string | null; modifiers?: string[]; qty?: number; notes?: string | null }
interface SaveInput {
  orderId?: string | null;
  order?: { id: string; type: "dine_in" | "takeaway" | "delivery"; tableId?: string | null; guests?: number; customerName?: string; customerPhone?: string };
  lines?: NewLine[];
  send?: boolean;
}

/** Adds the dishes chosen on the phone (to a new order if there is none) and, if asked, sends them to the kitchen. */
export function saveOrder(env: RestEnv, raw: unknown) {
  const input = (raw ?? {}) as SaveInput;
  const lines = input.lines ?? [];
  if (!Array.isArray(lines) || lines.length > 200) throw new HttpError(400, "At most 200 dishes at a time.");
  for (const l of lines) {
    newClientId(l?.id);
    if (!l.menuItemId === !l.dealId) throw new HttpError(400, "Each line is a dish or a deal.");
  }
  return write(env, async (store, x, ctx) => {
    // Lines already saved (an earlier send whose answer was lost) are not added again.
    const saved = new Map<string, string>();
    for (const l of lines) {
      const r = (await x.execute(`SELECT tenant_id, order_id FROM rest_order_items WHERE id = ?`, [l.id])).rows[0];
      if (!r) continue;
      if (String(r.tenant_id) !== ctx.tenantId) throw new HttpError(409, "This line id is already used.");
      saved.set(l.id, String(r.order_id));
    }
    const fresh = lines.filter((l) => !saved.has(l.id));

    let orderId = input.orderId || saved.values().next().value || null;
    if (!orderId) {
      const o = input.order;
      if (!o) throw new HttpError(400, "Choose a table or an order type.");
      const id = newClientId(o.id);
      const before = (await x.execute(`SELECT tenant_id FROM rest_orders WHERE id = ?`, [id])).rows[0];
      if (before && String(before.tenant_id) !== ctx.tenantId) throw new HttpError(409, "This order id is already used.");
      if (before) orderId = id;
      else if (!fresh.length) throw new HttpError(400, "Add at least one dish.");
      else orderId = (await storeOver(env, x, ctx, firstId(id)).openOrder(o)).order.id;
    }

    for (const l of fresh) {
      // Re-opening a billed order is recorded first, so the line itself gets the phone's id.
      await store.editableOrder(orderId);
      const adding = storeOver(env, x, ctx, firstId(l.id));
      if (l.dealId) await adding.addDeal(orderId, l.dealId, l.qty ?? 1);
      else await adding.addItem(orderId, { menuItemId: l.menuItemId!, variant: l.variant, modifiers: l.modifiers, qty: l.qty, notes: l.notes });
    }

    let tickets = 0;
    if (input.send) {
      const now = await store.getOrder(orderId);
      if ((now.order.status === "open" || now.order.status === "billed") && now.items.some((i) => i.kitchen_status === "new")) {
        tickets = (await store.sendToKitchen(orderId)).length;
      }
    }
    return { ...(await orderView(store, orderId, ctx)), tickets };
  });
}

export interface Change { orderId?: unknown; itemId?: unknown; qty?: unknown; reason?: unknown; tableId?: unknown; into?: unknown; itemIds?: unknown; reserved?: unknown; to?: unknown; clientId?: unknown }

export function change(env: RestEnv, action: string, b: Change) {
  return write(env, async (store, x, ctx) => {
    const view = (id: string) => orderView(store, id, ctx);
    const reason = typeof b.reason === "string" ? b.reason.slice(0, 300) : "";
    switch (action) {
      case "qty": {
        const itemId = text(b.itemId, "The dish");
        await store.setItemQty(itemId, Number(b.qty));
        return view(text(b.orderId, "The order"));
      }
      case "cancel-item":
        await store.cancelItem(text(b.itemId, "The dish"), reason);
        return view(text(b.orderId, "The order"));
      case "bill": {
        const id = text(b.orderId, "The order");
        if ((await store.getOrder(id)).order.status !== "billed") await store.requestBill(id);
        return view(id);
      }
      case "move": {
        const id = text(b.orderId, "The order");
        const to = text(b.tableId, "The table");
        if ((await store.getOrder(id)).order.table_id !== to) await store.moveOrder(id, to);
        return view(id);
      }
      case "merge": {
        const into = text(b.into, "The other order");
        await store.mergeOrders(text(b.orderId, "The order"), into);
        return view(into);
      }
      case "split": {
        const id = text(b.orderId, "The order");
        const splitId = newClientId(b.clientId);
        const before = (await x.execute(`SELECT tenant_id FROM rest_orders WHERE id = ?`, [splitId])).rows[0];
        if (before && String(before.tenant_id) !== ctx.tenantId) throw new HttpError(409, "This order id is already used.");
        if (before) return view(splitId);
        await store.editableOrder(id);
        await storeOver(env, x, ctx, firstId(splitId)).splitOrder(id, ids(b.itemIds));
        return view(splitId);
      }
      case "cancel-order": {
        const id = text(b.orderId, "The order");
        if ((await store.getOrder(id)).order.status !== "cancelled") await store.cancelOrder(id, reason);
        return view(id);
      }
      case "reserve":
        await store.setTableReserved(text(b.tableId, "The table"), Boolean(b.reserved));
        return { ok: true };
      case "kitchen": {
        const to = text(b.to, "The step") as KitchenStatus;
        if (!["preparing", "ready", "served"].includes(to)) throw new HttpError(400, "Unknown step.");
        const wanted = ids(b.itemIds);
        const queue = await store.kitchenQueue();
        // A dish already there (marked on another screen, or a repeat) is left as it is.
        await store.setKitchenStatus(wanted.filter((id) => queue.some((q) => q.id === id && q.kitchen_status !== to)), to);
        return { ok: true };
      }
      default:
        throw new HttpError(400, "Unknown request.");
    }
  });
}

// ── Kitchen ───────────────────────────────────────────────────────────

export const kitchen = (env: RestEnv) =>
  read(env, async (store) => {
    const tickets = new Map<string, { orderId: string; kotNo: number | null; station: string; table: string | null; type: string; orderNo: number; sentAt: string | null; items: unknown[] }>();
    for (const i of await store.kitchenQueue()) {
      const key = `${i.order_id}:${i.kot_no}`;
      const t = tickets.get(key) ?? { orderId: i.order_id, kotNo: i.kot_no, station: i.station || "Kitchen", table: i.table_name, type: i.order_type, orderNo: i.order_no, sentAt: i.sent_at, items: [] };
      t.items.push({ id: i.id, name: i.name, qty: i.qty, status: i.kitchen_status, modifiers: list<string>(i.modifiers), notes: i.notes });
      tickets.set(key, t);
    }
    return { tickets: [...tickets.values()] };
  });

// ── Bill and payment ──────────────────────────────────────────────────

interface BillInput { orderId?: unknown; offerCodes?: unknown; coupon?: unknown; discount?: unknown; methods?: unknown }
const METHODS = ["cash", "card", "bank", "digital"];
const codes = (v: unknown) => (Array.isArray(v) ? v.filter((c): c is string => typeof c === "string").slice(0, 10) : []);

export function billPreview(env: RestEnv, raw: unknown) {
  const b = (raw ?? {}) as BillInput;
  return read(env, async (store) => {
    const p = await store.previewBill(text(b.orderId, "The order"), {
      offerCodes: codes(b.offerCodes),
      coupon: typeof b.coupon === "string" && b.coupon ? b.coupon : null,
      manualDiscount: Number(b.discount) || 0,
      methods: codes(b.methods).filter((m): m is PayMethod => METHODS.includes(m)),
    });
    const total = toRupees(p.bill.totalPaisa);
    const paid = toRupees(list<{ amount: number }>(p.order.payments).reduce((s, x) => s + toPaisa(x.amount), 0));
    return {
      taxConfigured: p.taxConfigured,
      gross: toRupees(p.bill.grossPaisa),
      offers: p.promo.applied.map((a) => ({ code: a.code, name: a.name, discount: toRupees(a.discountPaisa) })),
      rejected: p.promo.rejected.map((r) => r.reason),
      discount: toRupees(p.manualDiscountPaisa),
      service: toRupees(p.bill.servicePaisa),
      tax: toRupees(p.bill.taxPaisa),
      taxRate: p.bill.taxRate,
      total,
      paid,
      due: toRupees(Math.max(0, toPaisa(total) - toPaisa(paid))),
    };
  });
}

/** MAVIN's server fiscalises right after the money is saved, as the website does; a failure is retried by the sweep. */
async function fiscalise(env: RestEnv, orderId: string) {
  const r = (await env.sql.execute(`SELECT value FROM settings WHERE key = ?`, [`${env.caller.tenantId}::${REST_SETTINGS.praServerManaged}`])).rows[0];
  if (r?.value === "true") await pra.submit(env.sql, env.caller, { orderId }, env.branch).catch(() => undefined);
}

interface PayInput extends BillInput { payments?: { method: PayMethod; amount: number }[]; paidBefore?: unknown; customerName?: unknown; customerPhone?: unknown }

export async function pay(env: RestEnv, raw: unknown) {
  const b = (raw ?? {}) as PayInput;
  const orderId = text(b.orderId, "The order");
  if (!Array.isArray(b.payments) || b.payments.length > 10) throw new HttpError(400, "Enter the amount received.");
  const done = await write(env, async (store) => {
    const { order } = await store.getOrder(orderId);
    if (order.status === "paid") return { finalized: true, change: 0, repeated: true, invoiceNo: order.invoice_no };
    // A part payment already on the bill that the phone did not know of: perhaps this very one, sent before.
    if (toPaisa(order.paid) !== toPaisa(Number(b.paidBefore) || 0)) {
      throw new HttpError(409, `Rs ${Number(order.paid).toFixed(2)} is already received on this order. Check the amount due before taking more.`);
    }
    const r = await store.pay(orderId, {
      payments: b.payments!.map((p) => ({ method: p?.method, amount: Number(p?.amount) || 0 })),
      offerCodes: codes(b.offerCodes),
      coupon: typeof b.coupon === "string" && b.coupon ? b.coupon : null,
      manualDiscount: Number(b.discount) || 0,
      customerName: typeof b.customerName === "string" ? b.customerName : null,
      customerPhone: typeof b.customerPhone === "string" ? b.customerPhone : null,
    });
    return { finalized: r.finalized, change: r.change, repeated: false, invoiceNo: r.order.invoice_no };
  });
  if (done.finalized) await fiscalise(env, orderId);
  return { orderId, ...done };
}

export async function refund(env: RestEnv, clientId: unknown, raw: unknown) {
  const id = newClientId(clientId);
  const b = (raw ?? {}) as { orderId?: unknown; itemIds?: unknown; reason?: unknown; method?: unknown };
  const orderId = text(b.orderId, "The invoice");
  const method = METHODS.includes(String(b.method)) ? (b.method as PayMethod) : "cash";
  const done = await write(env, async (_store, x, ctx) => {
    const before = (await x.execute(`SELECT tenant_id, invoice_no, total FROM rest_orders WHERE id = ?`, [id])).rows[0];
    if (before) {
      if (String(before.tenant_id) !== ctx.tenantId) throw new HttpError(409, "This refund id is already used.");
      return { id, invoiceNo: Number(before.invoice_no), total: Number(before.total), repeated: true };
    }
    const credit = await storeOver(env, x, ctx, firstId(id)).refund(orderId, { itemIds: ids(b.itemIds), reason: String(b.reason ?? ""), method });
    if (credit.id !== id) throw new HttpError(500, "The refund could not be saved safely. Nothing was changed.");
    return { id, invoiceNo: Number(credit.invoice_no), total: Number(credit.total), repeated: false };
  });
  await fiscalise(env, id);
  return done;
}

// ── Invoices and the receipt ──────────────────────────────────────────

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const invoices = (env: RestEnv, p: Record<string, string>) =>
  read(env, async (store, ctx) => {
    if (!DAY.test(p.from ?? "") || !DAY.test(p.to ?? "")) throw new HttpError(400, "Choose the dates.");
    const rows = await store.listOrders({ from: p.from, to: p.to, status: p.status || undefined });
    return {
      can: can(ctx),
      rows: rows.slice(0, 300).map((o: OrderRow & { table_name: string | null }) => ({
        id: o.id, no: o.order_no, invoiceNo: o.invoice_no, type: o.order_type, table: o.table_name, status: o.status,
        refundOf: o.refund_of, total: o.total, at: o.invoiced_at ?? o.opened_at ?? o.created_at, cashier: o.cashier_name, pra: o.pra_status,
      })),
    };
  });

/** Everything the printed receipt shows (components/restaurant/ui.tsx ReceiptView). */
export const receipt = (env: RestEnv, id: unknown) =>
  read(env, async (store) => {
    const { order, items } = await store.getOrder(text(id, "The invoice"));
    const t = (await env.sql.execute(`SELECT name, address, phone FROM tenants WHERE id = ?`, [env.caller.tenantId])).rows[0];
    const managed = (await store.settings.get(REST_SETTINGS.praServerManaged)) === "true";
    const info = managed ? await pra.status(env.sql, env.caller, env.branch).then((s) => (s as { receipt?: { pntn: string | null; branchAddress: string | null; qrTemplate: string | null; outageText: string | null } | null }).receipt ?? null).catch(() => null) : null;
    const table = order.table_id ? (await store.listTables(true)).find((x) => x.id === order.table_id)?.name ?? null : null;
    const offers = (() => {
      try {
        return JSON.parse(order.offers || "null") as { applied?: { code: string; discountPaisa: number }[]; manualDiscount?: number } | null;
      } catch {
        return null;
      }
    })();
    const fiscal = order.pra_invoice_no && order.pra_status === "accepted" ? order.pra_invoice_no : null;
    return {
      business: { name: String(t?.name ?? "Restaurant"), address: (info?.branchAddress || t?.address) ?? null, phone: t?.phone ?? null, pntn: info?.pntn ?? null },
      credit: Boolean(order.refund_of),
      invoiceNo: order.invoice_no, orderNo: order.order_no, at: order.invoiced_at, type: order.order_type, table,
      cashier: order.cashier_name, customer: order.customer_name, phone: order.customer_phone, notes: order.notes,
      lines: items.filter((i) => !i.parent_item_id && i.kitchen_status !== "cancelled").map((i) => line(i, items)),
      gross: order.gross,
      discounts: offers
        ? [...(offers.applied ?? []).map((o) => ({ label: `Offer ${o.code}`, amount: toRupees(o.discountPaisa) })), ...(offers.manualDiscount ? [{ label: "Discount", amount: offers.manualDiscount }] : [])]
        : order.discount > 0 ? [{ label: "Discount", amount: order.discount }] : [],
      service: order.service_charge, tax: order.tax, taxRate: order.tax_rate, total: order.total,
      payments: list<{ method: string; amount: number }>(order.payments),
      pra: fiscal
        ? { no: fiscal, qr: info?.qrTemplate ? info.qrTemplate.replace("{fiscal}", encodeURIComponent(fiscal)) : praVerifyUrl(fiscal) }
        : null,
      praNote: !fiscal && order.pra_status !== "not_required" ? info?.outageText ?? null : null,
    };
  });
