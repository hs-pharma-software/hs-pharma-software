/** Distributor sales, bookings and deliveries for the Android app, over the
 * website's own store (see appDist.ts). Whatever a retry could do twice (an
 * invoice, a payment, a return) carries an id made on the phone and is one
 * transaction, so sending it again returns the first result. */
import { randomUUID } from "node:crypto";
import { answered, contextOf, storeOver, UUID, type DistEnv, type Execute } from "./appDist";
import { HttpError } from "./db";
import type { DistStore } from "../lib/dist/store.ts";

type Sale = Parameters<DistStore["createSale"]>[0];
type Booking = Parameters<DistStore["createBooking"]>[0];
type Method = "cash" | "bank" | "cheque" | "digital";

const readStore = async (env: DistEnv) => storeOver(env, env.sql, await contextOf(env), randomUUID);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const id = (v: unknown, what: string) => {
  if (typeof v !== "string" || !v) throw new HttpError(400, `Choose the ${what}.`);
  return v;
};
const method = (v: unknown): Method => (v === "bank" || v === "cheque" || v === "digital" ? v : "cash");
const lines = <T>(v: T[] | undefined): T[] => {
  if (!Array.isArray(v) || !v.length) throw new HttpError(400, "Add at least one product.");
  if (v.length > 300) throw new HttpError(400, "At most 300 lines in one document.");
  return v;
};

/** One transaction; its first new record takes the phone's id, and a repeat is answered from it. */
async function once<T extends { id: string }>(
  env: DistEnv,
  clientId: unknown,
  found: (x: Execute, id: string, tenantId: string) => Promise<T | null>,
  work: (store: DistStore, id: string) => Promise<T>,
): Promise<T & { repeated: boolean }> {
  if (typeof clientId !== "string" || !UUID.test(clientId)) throw new HttpError(400, "The request has no id. Update the app.");
  const ctx = await contextOf(env);
  if (!env.sql.transaction) throw new HttpError(500, "This database cannot save it safely.");
  return env.sql.transaction(async (x) => {
    const before = await found(x, clientId, env.caller.tenantId!);
    if (before) return { ...before, repeated: true };
    let first = true;
    const store = storeOver(env, x, ctx, () => {
      if (!first) return randomUUID();
      first = false;
      return clientId;
    });
    const made = await work(store, clientId);
    return { ...made, repeated: false };
  });
}

const foundDoc = (type: "sale" | "sale_return") => async (x: Execute, docId: string, tenantId: string) => {
  const d = (await x.execute(`SELECT tenant_id, doc_type, doc_no, total, wht_amount, balance FROM dist_docs WHERE id = ?`, [docId])).rows[0];
  if (!d) return null;
  if (String(d.tenant_id) !== tenantId || d.doc_type !== type) throw new HttpError(409, "This id is already used.");
  return { id: docId, no: Number(d.doc_no), total: Number(d.total) + Number(d.wht_amount), balance: Number(d.balance) };
};
const docAnswer = (d: { id: string; doc_no: number; total: number; wht_amount: number; balance: number }) => ({
  id: d.id, no: Number(d.doc_no), total: Number(d.total) + Number(d.wht_amount), balance: Number(d.balance),
});

// ── What selling needs, also kept on the phone ──

export function salesCatalog(env: DistEnv) {
  return answered(async () => {
    const store = await readStore(env);
    const config = await store.config();
    if (!config) throw new HttpError(409, "The distributor administrator must first choose the distributor type (Distributor Settings).");
    const { perms } = await store.myPerms();
    const me = await store.me();
    const has = (p: string) => perms.includes(p);
    const products = has("catalog.view") ? await store.listProducts() : [];
    const customers = has("customers.view") ? await store.listCustomers({ status: "active" }) : [];
    const schemes = has("catalog.view") ? await store.listSchemes() : [];
    const now = new Date().toISOString().slice(0, 10);
    return {
      mode: config.mode,
      can: Object.fromEntries(perms.map((p) => [p, true])),
      salesman: me ? { id: me.id, name: me.name, companyIds: JSON.parse(me.company_ids || "[]") as string[] } : null,
      location: { requiredForBooking: config.settings.location.requiredForBooking, atCustomer: config.settings.booking.atCustomer },
      customers: customers.map((c) => ({ id: c.id, code: c.code, name: c.business_name, owner: c.owner_name, mobile: c.mobile, address: c.address, lat: c.lat, lng: c.lng })),
      products: products.map((p) => ({ id: p.id, code: p.code, barcode: p.barcode, name: p.name, companyId: p.company_id, company: p.company_name, unit: p.unit, price: p.trade_price, taxRate: p.sales_tax_rate, stock: p.stock })),
      schemes: schemes.filter((s) => !s.valid_to || s.valid_to >= now).map((s) => ({ productId: s.product_id, minQty: s.min_qty, bonusQty: s.bonus_qty, extraPct: s.extra_disc_pct, from: s.valid_from, to: s.valid_to })),
    };
  });
}

/** Batches in stock (earliest expiry first) for one product. */
export function salesStock(env: DistEnv, productId: unknown) {
  return answered(async () => {
    const s = await (await readStore(env)).productStock(id(productId, "product"));
    return { stock: s.stock, batches: s.batches };
  });
}

// ── Invoices ──

export function docList(env: DistEnv, q: { type?: unknown; from?: unknown; to?: unknown; search?: unknown }) {
  return answered(async () => {
    const type = q.type === "sale_return" ? "sale_return" : "sale";
    const rows = await (await readStore(env)).listDocs({ type, from: day(q.from), to: day(q.to), search: text(q.search) || undefined });
    return {
      rows: rows.map((d) => ({ id: d.id, no: d.doc_no, date: d.date, party: d.party_name, total: Number(d.total) + Number(d.wht_amount), balance: d.balance })),
    };
  });
}

export function docView(env: DistEnv, docId: unknown) {
  return answered(async () => {
    const store = await readStore(env);
    const { doc: d, items } = await store.getDoc(id(docId, "invoice"));
    if (d.doc_type !== "sale" && d.doc_type !== "sale_return") throw new HttpError(404, "Invoice not found.");
    const { perms } = await store.myPerms();
    const customer = perms.includes("customers.view") ? await store.getCustomer(d.party_id).catch(() => null) : null;
    return {
      doc: {
        id: d.id, type: d.doc_type, no: d.doc_no, date: d.date, party: d.party_name, partyId: d.party_id, address: d.party_address, ntn: d.party_ntn, cnic: d.party_cnic,
        mobile: customer?.mobile ?? null, description: d.description, gross: d.gross, discount: d.discount, tax: d.sales_tax, goods: d.total,
        whtSection: d.wht_section, whtRate: d.wht_rate, whtBase: d.wht_base, whtStatus: d.wht_status, wht: d.wht_amount, payable: Number(d.total) + Number(d.wht_amount), paid: d.paid, balance: d.balance,
        delivery: d.delivery_status ?? null,
      },
      items: items.map((i) => ({
        id: i.id, code: i.code, name: i.name, unit: i.unit, qty: i.qty, bonus: i.bonus_qty, price: i.price, discount: i.discount, taxRate: i.sales_tax_rate,
        tax: i.sales_tax, total: i.line_total, batch: i.batch_no, expiry: i.expiry, returnable: Math.round((Number(i.qty) - Number(i.returned_qty)) * 1000) / 1000,
      })),
      can: { pay: perms.includes("payments.receive"), return: perms.includes("invoices.return"), deliver: perms.includes("deliveries.manage") },
    };
  });
}

function checkSale(raw: unknown): Sale {
  const i = (raw ?? {}) as Sale;
  id(i.customerId, "customer");
  lines(i.lines);
  return { customerId: i.customerId, lines: i.lines, billDiscount: i.billDiscount, description: i.description, wht: i.wht, payments: i.payments, date: day(i.date) };
}

export function salePreview(env: DistEnv, raw: unknown) {
  return answered(async () => (await readStore(env)).previewSale(checkSale(raw)));
}

export function bookingPreview(env: DistEnv, raw: unknown) {
  return answered(async () => (await readStore(env)).previewBooking({ lines: lines((raw as Booking | undefined)?.lines) }));
}

export function saleCreate(env: DistEnv, clientId: unknown, raw: unknown) {
  return answered(async () => {
    const input = checkSale(raw);
    return once(env, clientId, foundDoc("sale"), async (store, docId) => {
      const { doc } = await store.createSale(input);
      if (doc.id !== docId) throw new HttpError(500, "The invoice could not be saved safely. Nothing was changed.");
      return docAnswer(doc);
    });
  });
}

/** A credit note; from a delivery it also moves the delivery on ("returned" whole, "deliver" the rest). */
export function saleReturn(env: DistEnv, clientId: unknown, raw: unknown) {
  return answered(async () => {
    const i = (raw ?? {}) as { invoiceId?: unknown; lines?: { itemId: string; qty: number }[]; reason?: unknown; delivery?: unknown };
    const invoiceId = id(i.invoiceId, "invoice");
    const picked = lines(i.lines);
    return once(env, clientId, foundDoc("sale_return"), async (store, docId) => {
      const { doc } = await store.createSaleReturn({ invoiceId, lines: picked, reason: text(i.reason) });
      if (doc.id !== docId) throw new HttpError(500, "The return could not be saved safely. Nothing was changed.");
      if (i.delivery === "returned" || i.delivery === "deliver") await store.deliveryStep(invoiceId, i.delivery, text(i.reason));
      return docAnswer(doc);
    });
  });
}

/** Money received on an invoice; with settle (a delivery) it also closes the delivery. */
export function salePayment(env: DistEnv, clientId: unknown, raw: unknown) {
  return answered(async () => {
    const i = (raw ?? {}) as { docId?: unknown; amount?: unknown; method?: unknown; reference?: unknown; settle?: unknown };
    const docId = id(i.docId, "invoice");
    const amount = Number(i.amount);
    if (!(amount > 0)) throw new HttpError(400, "Enter an amount.");
    return once(
      env,
      clientId,
      async (x, paymentId, tenantId) => {
        const p = (await x.execute(`SELECT tenant_id, doc_id FROM dist_payments WHERE id = ?`, [paymentId])).rows[0];
        if (!p) return null;
        if (String(p.tenant_id) !== tenantId || p.doc_id !== docId) throw new HttpError(409, "This id is already used.");
        return { id: paymentId };
      },
      async (store, paymentId) => {
        const { doc } = await store.getDoc(docId);
        if (doc.doc_type !== "sale") throw new HttpError(400, "Payments are taken on a sales invoice.");
        await store.receivePayment({ partyType: "customer", partyId: doc.party_id, docId, amount, method: method(i.method), reference: text(i.reference) || null });
        if (i.settle) {
          const due = Math.round((Number(doc.balance) - amount) * 100) / 100;
          await store.deliveryStep(docId, "settle", due > 0 ? `Part paid; Rs ${due.toFixed(2)} on the customer's balance` : "Paid in full");
        }
        return { id: paymentId };
      },
    );
  });
}

// ── Bookings ──

export function bookingList(env: DistEnv, q: { status?: unknown; from?: unknown; to?: unknown }) {
  return answered(async () => {
    const store = await readStore(env);
    const rows = await store.listBookings({ status: text(q.status) || undefined, from: day(q.from), to: day(q.to) });
    return { rows: rows.map((b) => ({ id: b.id, no: b.booking_no, date: b.date, party: b.customer_name, salesman: b.salesman_name, total: b.total, status: b.status })) };
  });
}

export function bookingView(env: DistEnv, bookingId: unknown) {
  return answered(async () => {
    const store = await readStore(env);
    const { booking: b, items, events } = await store.getBooking(id(bookingId, "booking"));
    const { perms } = await store.myPerms();
    const customer = perms.includes("customers.view") ? await store.getCustomer(b.customer_id).catch(() => null) : null;
    const approve = perms.includes("bookings.approve");
    const open = ["draft", "submitted", "pending_approval", "approved"].includes(b.status);
    return {
      booking: {
        id: b.id, no: b.booking_no, date: b.date, status: b.status, total: b.total, notes: b.notes, note: b.decision_note, invoiceId: b.invoice_id ?? null,
        party: customer?.business_name ?? "", address: customer?.address ?? null, mobile: customer?.mobile ?? null,
        lat: b.loc_lat, lng: b.loc_lng, accuracy: b.loc_accuracy, distance: b.loc_distance_m,
      },
      items: items.map((i) => ({ code: i.code, name: i.name, unit: i.unit, qty: i.qty, bonus: i.bonus_qty, price: i.price, discount: i.discount, tax: i.sales_tax, total: i.line_total })),
      events: events.map((e) => ({ at: e.created_at, to: e.to_status, by: e.user_name, note: e.note })),
      can: {
        ...Object.fromEntries(["bookings.submit", "bookings.approve", "invoices.create", "payments.receive", "invoices.edit_wht_rate"].map((p) => [p, perms.includes(p)])),
        // Its own maker may cancel until it is proceeded; after that only an approver.
        cancel: open && (approve || (b.status !== "approved" && b.created_by === env.caller.userId)),
      },
    };
  });
}

/** Whether this login must be at the shop to book, and how far it is. */
export function bookingCheck(env: DistEnv, customerId: unknown) {
  return answered(async () => (await readStore(env)).bookingLocationCheck(id(customerId, "customer")));
}

/** Saves the booking (once, by the phone's reference), then submits it if asked.
 * A refused submission (location, for one) leaves the saved draft and says why. */
export function bookingCreate(env: DistEnv, clientId: unknown, raw: unknown, submit: unknown) {
  return answered(async () => {
    if (typeof clientId !== "string" || !UUID.test(clientId)) throw new HttpError(400, "The booking has no id. Update the app.");
    const i = (raw ?? {}) as Booking;
    id(i.customerId, "customer");
    lines(i.lines);
    const ctx = await contextOf(env);
    const made = await env.sql.transaction!(async (x) => storeOver(env, x, ctx, randomUUID).createBooking({ clientRef: clientId, customerId: i.customerId, lines: i.lines, notes: i.notes }));
    let b = made.booking;
    let submitError: string | null = null;
    if (submit && b.status === "draft") {
      try {
        b = (await env.sql.transaction!(async (x) => storeOver(env, x, ctx, randomUUID).submitBooking(b.id))).booking;
      } catch (e) {
        if (!(e instanceof Error) || e.name !== "DistError") throw e;
        submitError = e.message;
      }
    }
    return { id: b.id, no: b.booking_no, total: b.total, status: b.status, submitError };
  });
}

export function bookingStep(env: DistEnv, bookingId: unknown, step: unknown, note: unknown) {
  return answered(async () => {
    const b = id(bookingId, "booking");
    const ctx = await contextOf(env);
    return env.sql.transaction!(async (x) => {
      const store = storeOver(env, x, ctx, randomUUID);
      if (step === "submit") await store.submitBooking(b);
      else if (step === "approve") await store.decideBooking(b, "approved", text(note) || undefined);
      else if (step === "reject") await store.decideBooking(b, "rejected", text(note));
      else if (step === "cancel") await store.cancelBooking(b, text(note));
      else throw new HttpError(400, "Unknown step.");
      return { ok: true };
    });
  });
}

/** What the invoice from this booking would come to. */
export function convertPreview(env: DistEnv, bookingId: unknown) {
  return answered(async () => {
    const store = await readStore(env);
    const { booking, items } = await store.getBooking(id(bookingId, "booking"));
    // The booked discount is the whole discount in rupees, so it is passed as such.
    const p = await store.previewWht(booking.customer_id, items.map((i) => ({ productId: i.product_id, qty: i.qty, price: i.price, discount: i.discount })));
    return { goods: p.goods, section: p.treatment.section, status: p.treatment.status, rate: p.treatment.rate, wht: p.amount, payable: p.payable, note: p.treatment.note, blocked: p.treatment.blocked };
  });
}

/** Approved booking to invoice. The booking can be invoiced only once, so a
 * repeat after a lost answer returns that invoice. */
export function bookingConvert(env: DistEnv, bookingId: unknown, raw: unknown) {
  return answered(async () => {
    const b = id(bookingId, "booking");
    const i = (raw ?? {}) as { paid?: unknown; method?: unknown; whtRate?: unknown; reason?: unknown };
    const ctx = await contextOf(env);
    return env.sql.transaction!(async (x) => {
      const store = storeOver(env, x, ctx, randomUUID);
      const { booking } = await store.getBooking(b);
      if (booking.status === "converted" && booking.invoice_id) return { ...docAnswer((await store.getDoc(booking.invoice_id)).doc), repeated: true };
      const paid = Number(i.paid);
      const { doc } = await store.convertBooking(b, {
        payments: paid > 0 ? [{ method: method(i.method), amount: paid }] : [],
        wht: i.whtRate == null || i.whtRate === "" ? undefined : { rate: Number(i.whtRate), reason: text(i.reason) },
      });
      return { ...docAnswer(doc), repeated: false };
    });
  });
}

// ── Deliveries ──

export function deliveryList(env: DistEnv, status: unknown) {
  return answered(async () => {
    const want = ["open", "pending", "collected", "delivered", "returned", "settled", "all"].includes(text(status)) ? (text(status) as "open") : "open";
    const store = await readStore(env);
    const rows = await store.deliveries({ status: want });
    return {
      can: await store.can("deliveries.manage"),
      rows: rows.map((d) => ({
        id: d.id, no: d.doc_no, date: d.date, party: d.party_name, address: d.party_address, mobile: d.customer_mobile, booking: d.booking_no,
        payable: Number(d.total) + Number(d.wht_amount), balance: d.balance, returned: d.returned, status: d.delivery_status ?? "",
      })),
    };
  });
}

/** Collect or deliver. Returns and payments move the delivery with themselves. */
export function deliveryStep(env: DistEnv, docId: unknown, step: unknown) {
  return answered(async () => {
    const d = id(docId, "invoice");
    if (step !== "collect" && step !== "deliver" && step !== "settle") throw new HttpError(400, "Unknown step.");
    const ctx = await contextOf(env);
    return env.sql.transaction!(async (x) => {
      const store = storeOver(env, x, ctx, randomUUID);
      // Closing without a payment is only for a delivery with nothing due.
      if (step === "settle" && Number((await store.getDoc(d)).doc.balance) > 0) throw new HttpError(409, "Money is still due on this invoice.");
      await store.deliveryStep(d, step);
      return { ok: true };
    });
  });
}
