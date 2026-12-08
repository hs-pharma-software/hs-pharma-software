import { dbSelect } from "../db";
import { createTenantRepo, LINE_REFS } from "./base";
import { useAuthStore } from "../../store/authStore";
import { receiveStock, deductStock, listAvailableBatches, restoreStock, serviceProductIds } from "./stock";
import { imeiTrackedIds, releaseInvoiceImeis } from "./imei";
import { STOCK_EPS } from "../batchAllocation";
import { INVOICE_NUMBERS, nextDocNo, settleCode, settleDocNo } from "./docNumbers";
import type { Invoice, InvoiceItem } from "../types2";
import { localDate } from "../localDate";

const baseInvoicesRepo = createTenantRepo<Invoice>("invoices");
/** Invoices; a saved bill keeps a number no other bill of the business has. */
export const invoicesRepo = {
  ...baseInvoicesRepo,
  async create(data: Partial<Invoice>): Promise<Invoice> {
    const created = await baseInvoicesRepo.create(data);
    const q = created as Invoice & { is_quotation?: number; quotation_no?: number | null };
    if (q.is_quotation && q.quotation_no != null) {
      // Quotations have their own numbers, settled the same way.
      const no = await settleCode({ table: "invoices", column: "quotation_no", id: created.id, createdAt: created.created_at, value: Number(q.quotation_no), scope: { sql: "is_quotation = 1", params: [] }, regenerate: () => nextQuotationNo() });
      return no === Number(q.quotation_no) ? created : ({ ...created, quotation_no: no } as Invoice);
    }
    if (created.invoice_no == null || q.is_quotation) return created;
    const no = await settleDocNo(INVOICE_NUMBERS, created.id, Number(created.invoice_no), created.created_at);
    return no === Number(created.invoice_no) ? created : { ...created, invoice_no: no };
  },
};
export const invoiceItemsRepo = createTenantRepo<InvoiceItem>("invoice_items", { refs: LINE_REFS });

function currentTenantId(): string | null {
  return useAuthStore.getState().currentTenant?.id ?? null;
}

export interface InvoiceListRow {
  id: string;
  invoice_no: number | null;
  /** Desktop app: the offline sale's reference (no number until sent). Not in every list. */
  offline_ref?: string | null;
  date: string;
  customer_name: string;
  salesman_name: string | null;
  total: number;
  payable: number;
  paid: number;
  balance: number;
  original_invoice_no: number | null;
  fbr_invoice_no: string | null;
  /** "hospital_surgery" for a surgery invoice (lines are admission charges, not products). */
  invoice_type: string | null;
}

export async function listInvoicesForGrid(opts: { isReturn?: boolean; isMemorized?: boolean } = {}): Promise<InvoiceListRow[]> {
  const { isReturn = false, isMemorized = false } = opts;
  return dbSelect<InvoiceListRow>(
    `
    SELECT i.id, i.invoice_no, i.offline_ref, i.date,
           COALESCE(NULLIF(i.customer_name, ''), c.name, 'Walk-in') AS customer_name,
           sm.name AS salesman_name,
           i.total, i.payable, i.paid, i.balance,
           orig.invoice_no AS original_invoice_no,
           i.fbr_invoice_no, i.invoice_type
    FROM invoices i
    LEFT JOIN customers c ON c.id = i.customer_id
    LEFT JOIN salesmen sm ON sm.id = i.salesman_id
    LEFT JOIN invoices orig ON orig.id = i.original_invoice_id
    WHERE i.deleted_at IS NULL AND i.tenant_id = ? AND i.is_return = ? AND i.is_memorized = ? AND i.is_quotation = 0
    ORDER BY i.created_at DESC
  `,
    [currentTenantId(), isReturn ? 1 : 0, isMemorized ? 1 : 0]
  );
}

/** One saved invoice as its view and print need it. */
export async function invoiceViewRow(id: string) {
  const invoice = await invoicesRepo.get(id);
  if (!invoice) return null;
  const [names] = await dbSelect<{ customer_name: string; salesman_name: string | null }>(
    `SELECT COALESCE(NULLIF(i.customer_name, ''), c.name, 'Walk-in') AS customer_name, sm.name AS salesman_name
     FROM invoices i LEFT JOIN customers c ON c.id = i.customer_id LEFT JOIN salesmen sm ON sm.id = i.salesman_id
     WHERE i.id = ? AND i.tenant_id = ?`,
    [id, currentTenantId()]
  );
  return { invoice, customerName: names?.customer_name ?? "Walk-in", salesmanName: names?.salesman_name ?? null };
}

export interface NarcoticInvoiceRow {
  id: string;
  invoice_no: number | null;
  date: string;
  customer_name: string;
  customer_phone: string | null;
  buyer_ntn_cnic: string | null;
  salesman_name: string | null;
  narcotic_items: string;
  total: number;
  /** The prescribing doctor (v94); null on sales from before it was asked. */
  doctor_name: string | null;
  doctor_reg_no: string | null;
}

/** Doctors named on earlier narcotics sales (most recent first), offered while typing. */
export async function recentDoctorNames(): Promise<{ name: string; regNo: string | null }[]> {
  try {
    return (await dbSelect<{ name: string; reg: string | null }>(
      `SELECT doctor_name AS name, MAX(doctor_reg_no) AS reg FROM invoices
       WHERE tenant_id = ? AND deleted_at IS NULL AND TRIM(COALESCE(doctor_name, '')) <> ''
       GROUP BY UPPER(TRIM(doctor_name)) ORDER BY MAX(created_at) DESC LIMIT 60`,
      [currentTenantId()]
    )).map((r) => ({ name: r.name, regNo: r.reg }));
  } catch {
    return []; // before migration v94
  }
}

/** Sale invoices that contain at least one product flagged is_narcotic. */
export async function listNarcoticInvoices(): Promise<NarcoticInvoiceRow[]> {
  return dbSelect<NarcoticInvoiceRow>(
    `
    SELECT i.id, i.invoice_no, i.date,
           COALESCE(NULLIF(i.customer_name, ''), c.name, 'Walk-in') AS customer_name,
           COALESCE(NULLIF(i.customer_phone, ''), c.phone) AS customer_phone,
           COALESCE(NULLIF(i.buyer_ntn_cnic, ''), c.cnic_ntn) AS buyer_ntn_cnic,
           sm.name AS salesman_name,
           i.doctor_name, i.doctor_reg_no,
           GROUP_CONCAT(
             p.name || ' x' ||
             CASE
               WHEN p.packing IS NOT NULL AND p.packing > 1
                    AND ABS((ii.qty + ii.bonus_qty) - ROUND(ii.qty + ii.bonus_qty)) > 0.001
               THEN CAST(CAST(ROUND((ii.qty + ii.bonus_qty) * p.packing) AS INTEGER) AS TEXT)
                    || COALESCE(' ' || su.name, '')
               ELSE CAST(CAST(ROUND(ii.qty + ii.bonus_qty) AS INTEGER) AS TEXT)
             END
           , ', ') AS narcotic_items,
           i.payable AS total
    FROM invoices i
    JOIN invoice_items ii ON ii.invoice_id = i.id AND ii.deleted_at IS NULL
    JOIN products p ON p.id = ii.product_id AND (p.tenant_id = ii.tenant_id OR p.tenant_id IS NULL) AND p.is_narcotic = 1
    LEFT JOIN uoms su ON su.id = p.secondary_unit_id
    LEFT JOIN customers c ON c.id = i.customer_id
    LEFT JOIN salesmen sm ON sm.id = i.salesman_id
    WHERE i.deleted_at IS NULL AND i.tenant_id = ? AND i.is_return = 0 AND i.is_memorized = 0 AND i.is_quotation = 0
    GROUP BY i.id
    ORDER BY i.date DESC, i.invoice_no DESC
  `,
    [currentTenantId()]
  );
}

/** How many real (non-return, non-quotation) invoices the current tenant has
 * created since the given month started \u2014 used to enforce a subscription
 * plan's `max_invoices_per_month` cap. */
export async function countInvoicesThisMonth(monthStartIso: string): Promise<number> {
  const rows = await dbSelect<{ n: number }>(
    `
    SELECT COUNT(*) as n FROM invoices
    WHERE deleted_at IS NULL AND tenant_id = ? AND is_return = 0 AND is_quotation = 0 AND date >= ?
  `,
    [currentTenantId(), monthStartIso]
  );
  return rows[0]?.n ?? 0;
}

/** For the Sale Item Return flow: find the original bill to return items
 * from, by invoice number or customer name. Only real, completed sales
 * (never other returns or memorized drafts) are eligible. */
export async function searchInvoicesForReturn(term: string): Promise<InvoiceListRow[]> {
  const like = `%${term}%`;
  const asNumber = Number(term);
  return dbSelect<InvoiceListRow>(
    `
    SELECT i.id, i.invoice_no, i.date,
           COALESCE(c.name, 'Walk-in') AS customer_name,
           sm.name AS salesman_name,
           i.total, i.payable, i.paid, i.balance,
           NULL AS original_invoice_no
    FROM invoices i
    LEFT JOIN customers c ON c.id = i.customer_id
    LEFT JOIN salesmen sm ON sm.id = i.salesman_id
    WHERE i.deleted_at IS NULL AND i.tenant_id = ? AND i.is_return = 0 AND i.is_memorized = 0 AND i.is_quotation = 0
      AND (i.invoice_no = ? OR COALESCE(c.name, 'Walk-in') LIKE ?)
    ORDER BY i.created_at DESC
    LIMIT 15
  `,
    [currentTenantId(), Number.isFinite(asNumber) ? asNumber : -1, like]
  );
}

/** One more than any bill number the business ever used (deleted bills too,
 * so a number is never given out twice). */
export async function nextInvoiceNo(): Promise<number> {
  return nextDocNo(INVOICE_NUMBERS);
}

export async function nextQuotationNo(): Promise<number> {
  const rows = await dbSelect<{ n: number | null }>(
    `SELECT MAX(quotation_no) as n FROM invoices WHERE deleted_at IS NULL AND tenant_id = ? AND is_quotation = 1`,
    [currentTenantId()]
  );
  return (rows[0]?.n ?? 0) + 1;
}

export interface QuotationListRow {
  id: string;
  quotation_no: number | null;
  date: string;
  customer_name: string;
  salesman_name: string | null;
  total: number;
  payable: number;
  converted_invoice_id: string | null;
  converted_invoice_no: number | null;
}

/** Quotations live in the same `invoices` table (is_quotation=1) but never
 * consume the invoice_no sequence and never touch stock \u2014 that only happens
 * when one is accepted, via convertQuotationToInvoice(). */
export async function listQuotations(): Promise<QuotationListRow[]> {
  return dbSelect<QuotationListRow>(
    `
    SELECT i.id, i.quotation_no, i.date,
           COALESCE(c.name, 'Walk-in') AS customer_name,
           sm.name AS salesman_name,
           i.total, i.payable,
           i.converted_invoice_id,
           conv.invoice_no AS converted_invoice_no
    FROM invoices i
    LEFT JOIN customers c ON c.id = i.customer_id
    LEFT JOIN salesmen sm ON sm.id = i.salesman_id
    LEFT JOIN invoices conv ON conv.id = i.converted_invoice_id
    WHERE i.deleted_at IS NULL AND i.tenant_id = ? AND i.is_quotation = 1
    ORDER BY i.created_at DESC
  `,
    [currentTenantId()]
  );
}

/** Deletes a quotation and its lines (soft delete, kept in the delete
 * history). A quotation already turned into an invoice is kept: its invoice
 * refers to it. Quotations never touched stock, so nothing goes back. */
export async function deleteQuotation(quotationId: string, reason: string): Promise<void> {
  const q = await invoicesRepo.get(quotationId);
  if (!q || !q.is_quotation) throw new Error("Quotation not found.");
  if (q.converted_invoice_id) throw new Error("This quotation was already turned into an invoice; it is kept for that invoice's record.");
  for (const item of await listItemsForInvoice(quotationId)) await invoiceItemsRepo.remove(item.id);
  await invoicesRepo.remove(quotationId, reason || "Quotation deleted", "Quotation");
}

/** Accepting a quotation creates a brand-new real invoice (fresh invoice_no,
 * today's date, actual stock deduction against currently available batches \u2014
 * a quotation never reserved stock, so it re-resolves FEFO batches at accept
 * time rather than trusting whatever batch it was quoted against) and
 * stamps `converted_invoice_id` back onto the quotation. The quotation row
 * itself is left in place (is_quotation stays 1) so it never leaks into
 * invoice lists/reports, just shows as converted. */
export async function convertQuotationToInvoice(quotationId: string): Promise<string> {
  const quotation = await invoicesRepo.get(quotationId);
  if (!quotation) throw new Error("Quotation not found");
  if (quotation.converted_invoice_id) return quotation.converted_invoice_id;

  const items = await listItemsForInvoice(quotationId);
  const invoiceNo = await nextInvoiceNo();
  const created = await invoicesRepo.create({
    invoice_no: invoiceNo,
    date: localDate(),
    inv_on: quotation.inv_on,
    invoice_type: quotation.invoice_type,
    description: quotation.description,
    salesman_id: quotation.salesman_id,
    customer_id: quotation.customer_id,
    total: quotation.total,
    charges: quotation.charges,
    discount_pct: quotation.discount_pct,
    discount_rs: quotation.discount_rs,
    tax_pct: quotation.tax_pct,
    payable: quotation.payable,
    paid: 0,
    balance: quotation.payable,
    is_return: 0,
    is_memorized: 0,
    is_quotation: 0,
    quotation_no: null,
    converted_invoice_id: null,
    original_invoice_id: null,
  });

  for (const item of items) {
    const batches = await listAvailableBatches(item.product_id);
    const needed = item.qty + item.bonus_qty;
    const match = batches.find((b) => b.batch_no === item.batch_no && b.qty >= needed) ?? batches[0];
    if (!match || match.qty < needed) {
      throw new Error(`Not enough stock for ${item.product_name} to accept this quotation (need ${needed}).`);
    }
    await deductStock(match.id, needed);
    await invoiceItemsRepo.create({
      invoice_id: created.id,
      product_id: item.product_id,
      batch_no: match.batch_no,
      packing: item.packing,
      uom_id: item.uom_id,
      avail_qty: match.qty,
      qty: item.qty,
      bonus_qty: item.bonus_qty,
      purchase_price: match.purchase_price,
      sale_price: item.sale_price,
      tax_pct: item.tax_pct,
      further_tax_pct: item.further_tax_pct,
      tax_rs: item.tax_rs,
      discount_pct: item.discount_pct,
      discount_rs: item.discount_rs,
      extra_disc_pct: item.extra_disc_pct ?? 0,
      total: item.total,
    });
  }

  await invoicesRepo.update(quotationId, { converted_invoice_id: created.id });
  return created.id;
}

/** Sums qty already returned against each product on a given original
 * invoice (across all its return invoices), so Sale Item Return can cap a
 * line at what's actually still returnable instead of the full original
 * qty every time. */
export async function getReturnedQtyByProduct(originalInvoiceId: string): Promise<Map<string, number>> {
  const rows = await dbSelect<{ product_id: string; qty: number }>(
    `
    SELECT ii.product_id, SUM(ii.qty) AS qty
    FROM invoice_items ii
    JOIN invoices i ON i.id = ii.invoice_id
    WHERE i.original_invoice_id = ? AND i.tenant_id = ? AND i.deleted_at IS NULL AND ii.deleted_at IS NULL
    GROUP BY ii.product_id
  `,
    [originalInvoiceId, currentTenantId()]
  );
  return new Map(rows.map((r) => [r.product_id, r.qty]));
}

export interface InvoiceItemWithProduct extends InvoiceItem {
  product_name: string;
  barcode: string | null;
  hs_code: string | null;
  /** A PRA service's PCT code (printed on a PRA Invoice instead of the HS code). */
  pct_code: string | null;
  packing: number;
  secondary_unit_id: string | null;
  secondary_unit_name: string | null;
}

export async function listItemsForInvoice(invoiceId: string): Promise<InvoiceItemWithProduct[]> {
  return dbSelect<InvoiceItemWithProduct>(
    `
    SELECT ii.*, p.name AS product_name, p.barcode, p.hs_code, p.pct_code,
           COALESCE(p.packing, 1) AS packing,
           p.secondary_unit_id,
           su.name AS secondary_unit_name
    FROM invoice_items ii
    LEFT JOIN products p ON p.id = ii.product_id AND (p.tenant_id = ii.tenant_id OR p.tenant_id IS NULL)
    LEFT JOIN uoms su ON su.id = p.secondary_unit_id
    WHERE ii.invoice_id = ? AND ii.tenant_id = ? AND ii.deleted_at IS NULL
  `,
    [invoiceId, currentTenantId()]
  );
}

/** Adds each line's qty+bonus_qty back into stock (re-creating the batch by
 * product_id+batch_no if it no longer exists) \u2014 used when editing or
 * deleting an invoice so stock stays correct either way. */
export async function restoreInvoiceStock(items: InvoiceItem[]): Promise<void> {
  const services = await serviceProductIds(items.map((i) => i.product_id));
  for (const item of items) {
    if (services.has(item.product_id)) continue;
    // A line sold with no batch number goes back into the product's stock row that has none, not into a new
    // row each time (editing such a bill again and again left a trail of small rows).
    if (!String(item.batch_no ?? "").trim()) {
      const [unbatched] = await dbSelect<{ id: string }>(
        `SELECT id FROM product_batches WHERE product_id = ? AND tenant_id = ? AND deleted_at IS NULL AND (batch_no IS NULL OR TRIM(batch_no) = '') ORDER BY qty DESC LIMIT 1`,
        [item.product_id, currentTenantId()]
      );
      if (unbatched) {
        await restoreStock(unbatched.id, item.qty + item.bonus_qty);
        continue;
      }
    }
    await receiveStock({
      productId: item.product_id,
      batchNo: item.batch_no,
      qty: item.qty + item.bonus_qty,
      purchasePrice: item.purchase_price,
      expiryDate: null,
      location: null,
    });
  }
}

/** Soft-deletes an invoice, its line items, and restores the stock they'd
 * deducted \u2014 the single place both "Delete" and "Edit" (delete-then-recreate
 * under the hood) route through, so stock bookkeeping can't drift between
 * the two actions. */
/** Turns a memorized draft into a real invoice dated today. A draft took no
 * stock, so its lines are taken from stock now (each from its own batch);
 * nothing is taken unless every line has enough. */
export async function convertMemorizedInvoice(invoiceId: string, today: string): Promise<Invoice> {
  // Handsets need their IMEIs picked: those drafts are converted by editing and saving them as an invoice.
  {
    const items = await listItemsForInvoice(invoiceId);
    if ((await imeiTrackedIds([...new Set(items.map((x) => x.product_id))])).size) {
      throw new Error("This draft has handsets: open it with Edit, pick their IMEIs, then save it as an invoice.");
    }
  }
  const inv = await invoicesRepo.get(invoiceId);
  if (!inv) throw new Error("Draft invoice not found.");
  if (!inv.is_memorized) throw new Error("This invoice is already converted.");
  const items = await listItemsForInvoice(invoiceId);
  if (!items.length) throw new Error("This draft has no items.");
  const plan: { batchId: string; qty: number }[] = [];
  const short: string[] = [];
  for (const item of items) {
    const need = Number(item.qty) + Number(item.bonus_qty || 0);
    const batches = await listAvailableBatches(item.product_id);
    const batch = batches.find((b) => b.batch_no === item.batch_no) ?? null;
    const name = (await dbSelect<{ name: string }>(`SELECT name FROM products WHERE id = ?`, [item.product_id]))[0]?.name ?? "item";
    const planned = plan.filter((p) => p.batchId === batch?.id).reduce((s, p) => s + p.qty, 0);
    if (!batch || batch.qty - planned < need - STOCK_EPS) {
      short.push(`${name}${item.batch_no ? ` (batch ${item.batch_no})` : ""}: need ${need}, in stock ${batch ? batch.qty - planned : 0}`);
      continue;
    }
    plan.push({ batchId: batch.id, qty: need });
  }
  if (short.length) throw new Error(`Not enough stock to convert. ${short.join("; ")}. Edit the draft to choose another batch or quantity.`);
  for (const p of plan) await deductStock(p.batchId, p.qty);
  return (await invoicesRepo.update(invoiceId, { is_memorized: 0, date: today }))!;
}

/** Deletes a memorized draft. A draft took no stock, so none is put back. */
export async function deleteMemorizedInvoice(invoiceId: string, reason?: string): Promise<void> {
  const inv = await invoicesRepo.get(invoiceId);
  if (!inv) throw new Error("Draft invoice not found.");
  if (!inv.is_memorized) throw new Error("This is no longer a draft; delete it from the invoice list.");
  for (const item of await listItemsForInvoice(invoiceId)) await invoiceItemsRepo.remove(item.id);
  await invoicesRepo.remove(invoiceId, reason, "Memorized Invoice");
}

export async function deleteInvoiceWithStockRestore(invoiceId: string, reason?: string): Promise<void> {
  const items = await listItemsForInvoice(invoiceId);
  await restoreInvoiceStock(items);
  // Mobile shop: the handsets sold on it are in stock again.
  await releaseInvoiceImeis(invoiceId);
  for (const item of items) {
    await invoiceItemsRepo.remove(item.id);
  }
  await invoicesRepo.remove(invoiceId, reason, "Invoice");
}

export interface SaleReturnEdit {
  date: string;
  paid: number;
  description: string | null;
  /** New returned quantity of each line (0 removes the line). */
  lines: { itemId: string; qty: number }[];
}

/** Changes a sale return: date, amount paid back, description and the
 * quantities returned. Stock follows the difference (more returned goes back
 * into stock, less comes out again), and a product is never returned beyond
 * what the original bill sold. Handsets (IMEI) keep their quantity. */
export async function editSaleReturn(returnId: string, edit: SaleReturnEdit): Promise<Invoice> {
  const ret = await invoicesRepo.get(returnId);
  if (!ret || ret.deleted_at || !ret.is_return) throw new Error("Return not found.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(edit.date)) throw new Error("Choose the return date.");
  const items = await listItemsForInvoice(returnId);
  const want = new Map(edit.lines.map((l) => [l.itemId, Math.max(0, Number(l.qty) || 0)]));
  const imei = await imeiTrackedIds([...new Set(items.map((i) => i.product_id))]);

  // Never more than the original bill sold, counting the other returns of it.
  if (ret.original_invoice_id) {
    const sold = new Map<string, number>();
    for (const i of await listItemsForInvoice(ret.original_invoice_id)) sold.set(i.product_id, (sold.get(i.product_id) ?? 0) + Number(i.qty));
    const returnedAll = await getReturnedQtyByProduct(ret.original_invoice_id);
    const thisReturn = new Map<string, number>();
    const newThis = new Map<string, number>();
    for (const i of items) {
      thisReturn.set(i.product_id, (thisReturn.get(i.product_id) ?? 0) + Number(i.qty));
      newThis.set(i.product_id, (newThis.get(i.product_id) ?? 0) + (want.get(i.id) ?? Number(i.qty)));
    }
    for (const i of items) {
      const others = (returnedAll.get(i.product_id) ?? 0) - (thisReturn.get(i.product_id) ?? 0);
      const max = (sold.get(i.product_id) ?? 0) - others;
      if ((newThis.get(i.product_id) ?? 0) > max + 1e-9) throw new Error(`${i.product_name}: at most ${Math.max(0, max)} can be returned against this bill.`);
    }
  }

  let total = 0;
  for (const i of items) {
    const qty = want.get(i.id) ?? Number(i.qty);
    if (imei.has(i.product_id) && Math.abs(qty - Number(i.qty)) > 1e-9) {
      throw new Error(`${i.product_name} is a handset (IMEI): its quantity can't be changed here. Delete this return and make it again.`);
    }
    total += qty * Number(i.sale_price);
  }
  if (total <= 0) throw new Error("A return needs at least one item. To undo it completely, delete it instead.");
  const paid = Math.max(0, Number(edit.paid) || 0);
  if (paid > total + 1e-9) throw new Error(`Paid back can't be more than the return total (${total.toFixed(2)}).`);

  const services = await serviceProductIds(items.map((i) => i.product_id));
  for (const i of items) {
    const qty = want.get(i.id) ?? Number(i.qty);
    const delta = qty - Number(i.qty);
    if (Math.abs(delta) < 1e-9) continue;
    if (services.has(i.product_id)) {
      // A service holds no stock: only the quantity on the return changes.
    } else if (delta > 0) {
      await receiveStock({ productId: i.product_id, batchNo: i.batch_no, qty: delta, purchasePrice: i.purchase_price, expiryDate: null, location: null });
    } else {
      const batches = await listAvailableBatches(i.product_id);
      const batch = batches.find((b) => b.batch_no === i.batch_no) ?? batches[0];
      if (!batch || batch.qty < -delta) throw new Error(`${i.product_name}: the returned stock is already sold, so the return can't be reduced by ${-delta}.`);
      await deductStock(batch.id, -delta);
    }
    if (qty <= 0) await invoiceItemsRepo.remove(i.id);
    else await invoiceItemsRepo.update(i.id, { qty, total: qty * Number(i.sale_price) });
  }
  return (await invoicesRepo.update(returnId, {
    date: edit.date, description: edit.description?.trim() || null,
    total, payable: total, paid, balance: total - paid,
  }))!;
}
