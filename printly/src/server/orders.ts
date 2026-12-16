/** Quotes, orders and money. A print job is released only in the same transaction that records payment. */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { ownBranch, requireShop } from "./auth.ts";
import type { Session } from "./auth.ts";
import { demoPaymentsOn, limits } from "./config.ts";
import type { Db, Q } from "./db.ts";
import { uploadSession } from "./documents.ts";
import { priceOf, readOptions } from "./pricing.ts";
import type { Product } from "./pricing.ts";
import { canPrint, extraPrices, kioskState, onlinePresets, onlinePrinters, qrKinds, rates } from "./shop.ts";
import * as wallet from "./wallet.ts";
import { AppError, audit, bad, conflict, missing, newToken, sha256, shortCode, text, uuid } from "./util.ts";

const productOf = (doc: any): Product | null => (doc.product ? { kind: doc.product, count: doc.product_count ?? 1 } : null);

async function priceItems(q: Q, branchId: string, sessionId: string, items: unknown) {
  if (!Array.isArray(items) || !items.length || items.length > limits.maxFiles) throw bad("Add at least one file.");
  const card = await rates(q, branchId);
  const printers = await onlinePrinters(q, branchId);
  const presets = await onlinePresets(q, branchId);
  const extra = await extraPrices(q, branchId);
  const lines = [];
  for (const item of items as any[]) {
    const [doc] = await q.query("SELECT * FROM documents WHERE id=$1 AND session_id=$2 AND deleted_at IS NULL", [uuid(item?.documentId, "File"), sessionId]);
    if (!doc) throw missing("One of your files");
    if (doc.status !== "ready") throw conflict("A file is still being prepared. Wait a moment.", "not_ready");
    const options = readOptions(item.options, doc.pages);
    // A file the shop prints by hand doesn't depend on what the automatic printers can do.
    if (!doc.shop_prints && !canPrint(printers, options, presets)) throw conflict(`The shop's printer can't print ${doc.file_name} with those settings right now.`, "unsupported");
    lines.push({ documentId: doc.id as string, fileName: doc.file_name as string, byHand: !!doc.shop_prints, options, ...priceOf(options, doc.pages, card, extra, productOf(doc)) });
  }
  return { lines, totalPaisa: lines.reduce((sum, l) => sum + l.pricePaisa, 0) };
}

export async function quote(db: Db, token: string, items: unknown) {
  const session = await uploadSession(db, token);
  return priceItems(db, session.branch_id, session.id, items);
}

export async function createOrder(db: Db, token: string, input: any, customerToken = "") {
  const session = await uploadSession(db, token);
  const method = input?.payMethod;
  if (method !== "cash" && method !== "transfer" && method !== "online" && method !== "wallet") throw bad("Choose how you'll pay.");
  // Signed in or not, anyone can print; only the wallet needs an account.
  const customer = customerToken || method === "wallet" ? await wallet.customerFor(db, customerToken) : null;
  return db.tx(async (q) => {
    const state = await kioskState(q, session.branch_id);
    if (!state.open) throw conflict(state.reason, "kiosk_closed");
    const [branch] = await q.query("SELECT * FROM branches WHERE id=$1", [session.branch_id]);
    if (method === "cash" && !branch.accept_cash) throw bad("This shop doesn't take cash for online prints.");
    if (method === "transfer" && !branch.transfer_details && !(await qrKinds(q, branch.id)).length) throw bad("This shop doesn't take bank transfers.");
    if (method === "online" && !demoPaymentsOn()) throw bad("Online payment isn't switched on yet.", "online_off");
    await q.query("SELECT 1 FROM upload_sessions WHERE id=$1 FOR UPDATE", [session.id]);
    if ((await q.query("SELECT 1 FROM orders WHERE session_id=$1", [session.id])).length) throw conflict("This order has already been placed.", "already_ordered");
    const priced = await priceItems(q, session.branch_id, session.id, input.items);
    // The total the customer saw must be the total we charge.
    if (input.expectedTotalPaisa !== priced.totalPaisa) throw conflict("The price has changed. Check the new total and confirm again.", "price_changed");

    const id = randomUUID(), tracking = newToken();
    let code = shortCode(4);
    for (let i = 0; i < 5; i++) {
      const clash = await q.query("SELECT 1 FROM orders WHERE branch_id=$1 AND collection_code=$2 AND created_at > now() - interval '24 hours'", [session.branch_id, code]);
      if (!clash.length) break;
      code = shortCode(4);
    }
    const payState = method === "cash" ? "awaiting_cash" : "unpaid";
    await q.query(
      `INSERT INTO orders (id, branch_id, session_id, tracking_hash, collection_code, total_paisa, pay_method, pay_state, expires_at, customer_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now() + make_interval(mins => $9), $10)`,
      [id, session.branch_id, session.id, sha256(tracking), code, priced.totalPaisa, method, payState, limits.unpaidMinutes, customer?.id ?? null],
    );
    for (const [seq, line] of priced.lines.entries()) {
      await q.query(
        `INSERT INTO print_jobs (id, order_id, branch_id, document_id, seq, options, printed_pages, sheets, price_paisa, state, by_hand)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,'held',$10)`,
        [randomUUID(), id, session.branch_id, line.documentId, seq, JSON.stringify(line.options), line.printedPages, line.sheets, line.pricePaisa, line.byHand],
      );
      await q.query("UPDATE documents SET expires_at = now() + make_interval(mins => $2), delete_after_print = $3 WHERE id=$1", [line.documentId, limits.unpaidMinutes, input.deleteAfterPrint === true]);
    }
    if (method === "wallet") {
      await wallet.spend(q, customer!.id, priced.totalPaisa, id);
      await q.query("INSERT INTO payments (id, order_id, method, provider, reference, amount_paisa, status, confirmed_at) VALUES ($1,$2,'wallet','wallet',$3,$4,'succeeded',now())", [randomUUID(), id, id, priced.totalPaisa]);
      await release(q, id, { automatic: true });
    }
    if (method === "cash") await notify(q, branch.tenant_id, branch.id, "cash_waiting", `Cash to collect for ${code}.`);
    return { trackingToken: tracking, collectionCode: code, totalPaisa: priced.totalPaisa };
  });
}

export async function notify(q: Q, tenantId: string, branchId: string | null, kind: string, message: string) {
  await q.query("INSERT INTO notifications (id, tenant_id, branch_id, kind, message) VALUES ($1,$2,$3,$4,$5)", [randomUUID(), tenantId, branchId, kind, message]);
}

async function orderByTracking(q: Q, tracking: string) {
  const [order] = await q.query("SELECT * FROM orders WHERE tracking_hash=$1", [sha256(tracking || "")]);
  if (!order) throw missing("This order");
  return order;
}

/** One word for the customer, from the payment state and the print states. */
export function customerStatus(payState: string, jobStates: string[]) {
  if (payState === "expired") return "expired";
  if (payState === "cancelled") return "cancelled";
  if (payState === "awaiting_cash") return "awaiting_cash_approval";
  if (payState === "verifying") return "verifying_payment";
  if (payState === "unpaid") return "awaiting_payment";
  if (payState === "refunded") return "refunded";
  if (payState === "refund_required" || payState === "refund_pending") return "refund_due";
  if (jobStates.includes("needs_attention")) return "needs_attention";
  if (jobStates.includes("failed")) return "failed";
  if (jobStates.every((s) => s === "completed")) return "completed";
  if (jobStates.includes("printing")) return "printing";
  if (jobStates.some((s) => s === "submitting" || s === "submitted")) return "submitted_to_printer";
  if (jobStates.some((s) => s === "claimed" || s === "downloading")) return "downloading";
  return "queued";
}

export async function track(db: Db, tracking: string) {
  const order = await orderByTracking(db, tracking);
  const [shop] = await db.query("SELECT name, slug, address, phone, transfer_details FROM branches WHERE id=$1", [order.branch_id]);
  const jobs = await db.query("SELECT seq, options, printed_pages, sheets, price_paisa, state, by_hand FROM print_jobs WHERE order_id=$1 ORDER BY seq", [order.id]);
  return {
    status: customerStatus(order.pay_state, jobs.map((j) => j.state)),
    collectionCode: order.collection_code,
    totalPaisa: order.total_paisa,
    payMethod: order.pay_method,
    payState: order.pay_state,
    createdAt: order.created_at,
    paidAt: order.paid_at,
    shop: { name: shop.name, slug: shop.slug, address: shop.address, phone: shop.phone },
    transferDetails: order.pay_method === "transfer" && order.pay_state === "unpaid" ? shop.transfer_details : null,
    qr: order.pay_method === "transfer" && order.pay_state === "unpaid" ? await qrKinds(db, order.branch_id) : [],
    jobs,
    problem: order.problem ? { message: order.problem, closed: !!order.problem_closed_at } : null,
    canReport: order.pay_state === "paid" && !order.problem && Date.now() - new Date(order.created_at).getTime() < REPORT_DAYS * 86_400_000,
  };
}

const REPORT_DAYS = 7;

/** "My pages didn't come out right." Tells the shop; only the shop can give money back. */
export async function reportProblem(db: Db, tracking: string, message: unknown) {
  const order = await orderByTracking(db, tracking);
  const what = text(message, "What went wrong", { max: 300 });
  await db.tx(async (q) => {
    const changed = await q.query(
      `UPDATE orders SET problem=$2, problem_at=now()
       WHERE id=$1 AND pay_state='paid' AND problem IS NULL AND created_at > now() - make_interval(days => $3) RETURNING id`,
      [order.id, what, REPORT_DAYS],
    );
    if (!changed.length) throw conflict("A problem can't be reported for this order now. Ask at the counter.");
    const [b] = await q.query("SELECT tenant_id FROM branches WHERE id=$1", [order.branch_id]);
    await notify(q, b.tenant_id, order.branch_id, "problem_reported", `Customer ${order.collection_code} reported a problem.`);
  });
}

/** Sorted out without a refund (reprinted by hand, explained at the counter). */
export async function closeProblem(db: Db, s: Session, orderId: string) {
  requireShop(s, "money");
  await db.tx(async (q) => {
    const order = await shopOrder(q, s, orderId);
    const changed = await q.query("UPDATE orders SET problem_closed_at=now() WHERE id=$1 AND problem IS NOT NULL AND problem_closed_at IS NULL RETURNING id", [order.id]);
    if (!changed.length) throw conflict("This order has no open problem.");
    await audit(q, s.tenantId, s.userId, "problem.closed", order.id);
  });
}

export async function cancelOrder(db: Db, tracking: string) {
  const order = await orderByTracking(db, tracking);
  await db.tx(async (q) => {
    const changed = await q.query("UPDATE orders SET pay_state='cancelled' WHERE id=$1 AND pay_state IN ('unpaid','awaiting_cash') RETURNING id", [order.id]);
    if (!changed.length) throw conflict("This order can't be cancelled now. Ask at the counter.");
    await q.query("UPDATE print_jobs SET state='cancelled', finished_at=now() WHERE order_id=$1", [order.id]);
  });
}

/** The customer says they've sent a transfer. Nothing prints until the shop agrees. */
export async function submitTransfer(db: Db, tracking: string, reference: unknown) {
  const order = await orderByTracking(db, tracking);
  const ref = text(reference, "Transaction reference", { max: 60 });
  if (order.pay_method !== "transfer") throw bad("This order isn't paid by transfer.");
  await db.tx(async (q) => {
    const changed = await q.query("UPDATE orders SET pay_state='verifying', expires_at = now() + make_interval(hours => $2) WHERE id=$1 AND pay_state='unpaid' RETURNING id", [order.id, limits.paidHours]);
    if (!changed.length) throw conflict("This order isn't waiting for a transfer.");
    await q.query("INSERT INTO payments (id, order_id, method, provider, reference, amount_paisa, status) VALUES ($1,$2,'transfer','manual',$3,$4,'pending')", [
      randomUUID(), order.id, `${order.id}:${ref}`, order.total_paisa,
    ]);
    await q.query("UPDATE documents SET expires_at = now() + make_interval(hours => $2) WHERE id IN (SELECT document_id FROM print_jobs WHERE order_id=$1)", [order.id, limits.paidHours]);
    const [b] = await q.query("SELECT tenant_id FROM branches WHERE id=$1", [order.branch_id]);
    await notify(q, b.tenant_id, order.branch_id, "transfer_waiting", `Check the transfer for ${order.collection_code}.`);
  });
}

/** Marks an order paid and releases its jobs. False when it was no longer waiting, so nothing happens twice. */
async function release(q: Q, orderId: string, { automatic = false } = {}) {
  const [order] = await q.query(
    "UPDATE orders SET pay_state='paid', paid_at=now() WHERE id=$1 AND pay_state IN ('unpaid','awaiting_cash','verifying') RETURNING *",
    [orderId],
  );
  if (!order) return false;
  // A payment nobody at the counter saw waits for the shop if it has switched auto-print off.
  const [branch] = await q.query("SELECT tenant_id, auto_print FROM branches WHERE id=$1", [order.branch_id]);
  if (!automatic || branch.auto_print) await q.query("UPDATE print_jobs SET state='queued', not_before=now() WHERE order_id=$1 AND state='held' AND NOT by_hand", [orderId]);
  else await notify(q, branch.tenant_id, order.branch_id, "ready_to_print", `${order.collection_code} has paid. Press Print.`);
  if ((await q.query("SELECT 1 FROM print_jobs WHERE order_id=$1 AND by_hand", [orderId])).length) {
    await notify(q, branch.tenant_id, order.branch_id, "print_by_hand", `${order.collection_code} has paid. Download their file and print it.`);
  }
  await q.query("UPDATE documents SET expires_at = now() + make_interval(hours => $2) WHERE id IN (SELECT document_id FROM print_jobs WHERE order_id=$1)", [orderId, limits.paidHours]);
  await q.query(
    `INSERT INTO ledger_entries (id, book, tenant_id, branch_id, kind, amount_paisa, source_id)
     SELECT $1, 'shop_print', b.tenant_id, b.id, 'sale_' || $2::text, $3, $4::uuid FROM branches b WHERE b.id=$5`,
    [randomUUID(), order.pay_method, order.total_paisa, order.id, order.branch_id],
  );
  if (order.customer_id) await wallet.rewardInviter(q, order.customer_id, order.total_paisa);
  return true;
}

async function shopOrder(q: Q, s: Session, orderId: string) {
  const [order] = await q.query("SELECT o.* FROM orders o JOIN branches b ON b.id=o.branch_id WHERE o.id=$1 AND b.tenant_id=$2 FOR UPDATE OF o", [uuid(orderId, "Order"), s.tenantId]);
  if (!order || (s.branchId && order.branch_id !== s.branchId)) throw missing("That order");
  return order;
}

export async function confirmCash(db: Db, s: Session, orderId: string, amountPaisa: unknown) {
  requireShop(s, "queue");
  await db.tx(async (q) => {
    const order = await shopOrder(q, s, orderId);
    if (order.pay_method !== "cash") throw bad("This order isn't a cash order.");
    if (order.pay_state !== "awaiting_cash") throw conflict(order.pay_state === "paid" ? "This cash was already confirmed." : "This order isn't waiting for cash.");
    if (amountPaisa !== order.total_paisa) throw bad("Confirm the exact amount of the order.");
    await q.query("INSERT INTO payments (id, order_id, method, provider, reference, amount_paisa, status, confirmed_by, confirmed_at) VALUES ($1,$2,'cash','counter',$3,$4,'succeeded',$5,now())", [
      randomUUID(), order.id, order.id, order.total_paisa, s.userId,
    ]);
    await release(q, order.id);
    await audit(q, s.tenantId, s.userId, "payment.cash_confirmed", order.id, { amountPaisa });
  });
}

/** The "Print" button for an order that paid while auto-print was off. */
export async function printNow(db: Db, s: Session, orderId: string) {
  requireShop(s, "queue");
  await db.tx(async (q) => {
    const order = await shopOrder(q, s, orderId);
    if (order.pay_state !== "paid") throw conflict("Only a paid order can be printed.");
    const sent = await q.query("UPDATE print_jobs SET state='queued', not_before=now() WHERE order_id=$1 AND state='held' AND NOT by_hand RETURNING id", [order.id]);
    if (!sent.length) throw conflict("This order has already been sent to print.");
    await audit(q, s.tenantId, s.userId, "order.print", order.id);
  });
}

const CHANGEABLE = ["paper", "media", "quality", "colour", "duplex", "copies", "photoSize", "finish", "layout"] as const;

/**
 * The shop corrects a job's settings before it prints. While the cash is still
 * to be collected the price follows; once paid, only a change that costs the same.
 */
export async function changeJob(db: Db, s: Session, jobId: string, input: any) {
  requireShop(s, "queue");
  return db.tx(async (q) => {
    const [found] = await q.query("SELECT order_id FROM print_jobs WHERE id=$1", [uuid(jobId, "Job")]);
    if (!found) throw missing("That job");
    const order = await shopOrder(q, s, found.order_id);
    const [job] = await q.query("SELECT * FROM print_jobs WHERE id=$1 FOR UPDATE", [jobId]);
    if (job.state !== "held" || job.by_hand || (order.pay_state !== "awaiting_cash" && order.pay_state !== "paid")) {
      throw conflict("These settings can't be changed now.");
    }
    const [doc] = await q.query("SELECT * FROM documents WHERE id=$1 AND deleted_at IS NULL", [job.document_id]);
    if (!doc) throw missing("The file");
    const wanted = { ...job.options };
    for (const key of CHANGEABLE) if (input?.[key] !== undefined) wanted[key] = input[key];
    const options = readOptions(wanted, doc.pages);
    if (!canPrint(await onlinePrinters(q, order.branch_id), options, await onlinePresets(q, order.branch_id))) throw conflict("No printer that is online can print it with those settings.", "unsupported");
    // The shop may raise the quality at the counter; with no extra price set, it costs nothing extra.
    const extra = await extraPrices(q, order.branch_id);
    const priced = priceOf(options, doc.pages, await rates(q, order.branch_id), { ...extra, high: { plain: 0, photo: 0, ...extra.high } }, productOf(doc));
    if (order.pay_state === "paid" && priced.pricePaisa !== Number(job.price_paisa)) throw conflict("The customer has already paid, and this change has a different price.", "price_changed");
    await q.query("UPDATE print_jobs SET options=$2::jsonb, printed_pages=$3, sheets=$4, price_paisa=$5 WHERE id=$1", [job.id, JSON.stringify(options), priced.printedPages, priced.sheets, priced.pricePaisa]);
    const [{ total }] = await q.query("SELECT sum(price_paisa)::bigint AS total FROM print_jobs WHERE order_id=$1", [order.id]);
    if (order.pay_state !== "paid") await q.query("UPDATE orders SET total_paisa=$2 WHERE id=$1", [order.id, total]);
    await audit(q, s.tenantId, s.userId, "job.settings_changed", job.id);
    return { totalPaisa: Number(total) };
  });
}

export async function decideTransfer(db: Db, s: Session, orderId: string, approve: boolean) {
  requireShop(s, "money");
  await db.tx(async (q) => {
    const order = await shopOrder(q, s, orderId);
    if (order.pay_state !== "verifying") throw conflict("This order has no transfer waiting.");
    await q.query("UPDATE payments SET status=$2, confirmed_by=$3, confirmed_at=now() WHERE order_id=$1 AND method='transfer' AND status='pending'", [order.id, approve ? "succeeded" : "rejected", s.userId]);
    if (approve) await release(q, order.id);
    else await q.query("UPDATE orders SET pay_state='unpaid', expires_at = now() + make_interval(mins => $2) WHERE id=$1", [order.id, limits.unpaidMinutes]);
    await audit(q, s.tenantId, s.userId, approve ? "payment.transfer_approved" : "payment.transfer_rejected", order.id);
  });
}

/** Money is owed back. It stays "owed" until someone, or a provider, confirms it was sent. */
export async function requireRefund(q: Q, orderId: string, reason: string) {
  const [order] = await q.query("UPDATE orders SET pay_state='refund_required', problem_closed_at = CASE WHEN problem IS NOT NULL THEN coalesce(problem_closed_at, now()) END WHERE id=$1 AND pay_state='paid' RETURNING *", [orderId]);
  if (!order) return false;
  await q.query("INSERT INTO refunds (id, order_id, amount_paisa, reason, status) VALUES ($1,$2,$3,$4,'required')", [randomUUID(), orderId, order.total_paisa, reason]);
  await q.query("UPDATE print_jobs SET state='cancelled', finished_at=now(), lease_until=NULL WHERE order_id=$1 AND state IN ('queued','held','needs_attention','failed')", [orderId]);
  const [b] = await q.query("SELECT tenant_id FROM branches WHERE id=$1", [order.branch_id]);
  // Wallet money is held by PrintLey, so it goes straight back; the shop has nothing to hand over.
  if (order.pay_method === "wallet") {
    await wallet.giveBack(q, order.customer_id, order.total_paisa, order.id);
    const [refund] = await q.query("UPDATE refunds SET status='completed', provider_ref='wallet', completed_at=now() WHERE order_id=$1 AND status='required' RETURNING id", [orderId]);
    await q.query("UPDATE orders SET pay_state='refunded' WHERE id=$1", [orderId]);
    await q.query("INSERT INTO ledger_entries (id, book, tenant_id, branch_id, kind, amount_paisa, source_id) VALUES ($1,'shop_print',$2,$3,'refund',$4,$5)", [randomUUID(), b.tenant_id, order.branch_id, -order.total_paisa, refund.id]);
    await notify(q, b.tenant_id, order.branch_id, "refunded", `${order.collection_code} was returned to the customer's wallet: ${reason}`);
    return true;
  }
  await notify(q, b.tenant_id, order.branch_id, "refund_due", `Refund due for ${order.collection_code}: ${reason}`);
  return true;
}

/** For cash and manual transfers: staff record that they handed the money back. */
export async function completeRefund(db: Db, s: Session, refundId: string, reference: unknown) {
  requireShop(s, "money");
  const ref = text(reference, "How it was returned", { max: 100 });
  await db.tx(async (q) => {
    const [refund] = await q.query(
      `SELECT r.*, o.pay_method, o.branch_id FROM refunds r JOIN orders o ON o.id=r.order_id JOIN branches b ON b.id=o.branch_id
       WHERE r.id=$1 AND b.tenant_id=$2 FOR UPDATE OF r`,
      [uuid(refundId, "Refund"), s.tenantId],
    );
    if (!refund) throw missing("That refund");
    if (refund.status === "completed") throw conflict("This refund is already recorded.");
    if (refund.pay_method === "online") throw conflict("An online payment is refunded through the payment provider and shows as done when the provider confirms it.");
    await q.query("UPDATE refunds SET status='completed', provider_ref=$2, completed_by=$3, completed_at=now() WHERE id=$1", [refund.id, ref, s.userId]);
    await q.query("UPDATE orders SET pay_state='refunded' WHERE id=$1", [refund.order_id]);
    await q.query("INSERT INTO ledger_entries (id, book, tenant_id, branch_id, kind, amount_paisa, source_id) VALUES ($1,'shop_print',$2,$3,'refund',$4,$5)", [
      randomUUID(), s.tenantId, refund.branch_id, -refund.amount_paisa, refund.id,
    ]);
    await audit(q, s.tenantId, s.userId, "refund.completed", refund.id, { amountPaisa: refund.amount_paisa });
  });
}

/** The shop decides to give money back for a paid order that hasn't printed properly. */
export async function refundOrder(db: Db, s: Session, orderId: string, reason: unknown) {
  requireShop(s, "money");
  const why = text(reason, "Reason", { max: 200 });
  await db.tx(async (q) => {
    const order = await shopOrder(q, s, orderId);
    const busy = await q.query("SELECT 1 FROM print_jobs WHERE order_id=$1 AND state IN ('claimed','downloading','submitting','submitted','printing')", [order.id]);
    if (busy.length) throw conflict("This order is printing. Wait for it to finish or fail first.");
    if (!(await requireRefund(q, order.id, why))) throw conflict("Only a paid order can be refunded.");
    await audit(q, s.tenantId, s.userId, "refund.requested", order.id, { reason: why });
  });
}

// ---------------------------------------------------------------------------
// Demo online provider: a stand-in that exercises the same checks a real
// gateway adapter must pass (signature, replay, amount, merchant). It cannot
// be switched on in production.
// ---------------------------------------------------------------------------

const demoSecret = () => process.env.PRINTLY_DEMO_SECRET || "demo-only-secret";
export const signDemo = (body: string) => createHmac("sha256", demoSecret()).update(body).digest("hex");

export async function startOnline(db: Db, tracking: string) {
  if (!demoPaymentsOn()) throw bad("Online payment isn't switched on yet.", "online_off");
  const order = await orderByTracking(db, tracking);
  if (order.pay_method !== "online" || order.pay_state !== "unpaid") throw conflict("This order isn't waiting for an online payment.");
  const [existing] = await db.query("SELECT reference FROM payments WHERE order_id=$1 AND provider='demo' AND status='pending'", [order.id]);
  if (existing) return { reference: existing.reference, demo: true };
  const reference = `DEMO-${shortCode(12)}`;
  await db.query("INSERT INTO payments (id, order_id, method, provider, reference, amount_paisa, status) VALUES ($1,$2,'online','demo',$3,$4,'pending')", [randomUUID(), order.id, reference, order.total_paisa]);
  return { reference, demo: true };
}

export async function demoWebhook(db: Db, rawBody: string, signature: string) {
  if (!demoPaymentsOn()) throw missing("That address");
  const expected = Buffer.from(signDemo(rawBody));
  const given = Buffer.from(signature || "");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new AppError(401, "bad_signature", "Signature check failed.");
  const event = JSON.parse(rawBody) as { eventId: string; reference: string; amountPaisa: number; currency: string; status: string };
  return db.tx(async (q) => {
    const fresh = await q.query("INSERT INTO webhook_events (provider, event_id) VALUES ('demo',$1) ON CONFLICT DO NOTHING RETURNING event_id", [text(event.eventId, "Event")]);
    if (!fresh.length) return { result: "duplicate" };
    const [payment] = await q.query("SELECT * FROM payments WHERE provider='demo' AND reference=$1 FOR UPDATE", [event.reference]);
    const done = async (result: string) => {
      await q.query("UPDATE webhook_events SET result=$2 WHERE provider='demo' AND event_id=$1", [event.eventId, result]);
      return { result };
    };
    if (!payment) return done("unknown_reference");
    if (event.currency !== "PKR" || event.amountPaisa !== payment.amount_paisa) return done("amount_mismatch");
    if (event.status !== "success") return done("not_successful");
    if (payment.status === "succeeded") return done("already_recorded");
    await q.query("UPDATE payments SET status='succeeded', confirmed_at=now() WHERE id=$1", [payment.id]);
    if (await release(q, payment.order_id, { automatic: true })) return done("paid");
    // The money arrived after the order expired or was cancelled: owe it back, print nothing.
    await q.query("UPDATE orders SET pay_state='paid', paid_at=now() WHERE id=$1 AND pay_state IN ('expired','cancelled')", [payment.order_id]);
    await requireRefund(q, payment.order_id, "Payment arrived after the order had closed");
    return done("late_refund_due");
  });
}

export async function branchNotifications(db: Db, s: Session, branchId?: string) {
  requireShop(s, "queue");
  const branch = await ownBranch(db, s, branchId);
  return db.query("SELECT id, kind, message, created_at FROM notifications WHERE branch_id=$1 AND read_at IS NULL ORDER BY created_at DESC LIMIT 30", [branch.id]);
}
