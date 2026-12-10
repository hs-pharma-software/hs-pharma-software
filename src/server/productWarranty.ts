import { randomInt, randomUUID } from "node:crypto";
import { businessType } from "@/config/businessTypes";
import { WARRANTY_ACTION, WARRANTY_LOGO_LIMIT, WARRANTY_UNITS, warrantyEnd, type ProductWarranty, type WarrantyDetails, type WarrantySummary, type WarrantyUnit } from "@/lib/productWarranty";
import { branchScopeFor } from "./branches";
import { HttpError } from "./db";
import { callerCan, type Caller } from "./sqlPolicy";
import type { Sql } from "./subSupers";

function requiredText(input: unknown, label: string, max: number): string {
  const value = typeof input === "string" ? input.trim() : "";
  if (!value || value.length > max) throw new HttpError(400, `Enter ${label} (up to ${max} characters).`);
  return value;
}

function purchaseNumber(): string {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "0123456789";
  const mixed = letters + digits;
  const pick = (alphabet: string) => alphabet[randomInt(alphabet.length)];
  return pick(letters) + Array.from({ length: 4 }, () => pick(mixed)).join("") + pick(digits);
}

export async function contractorWarranty(sql: Sql, caller: Caller, branch: string | null, body: Record<string, unknown>): Promise<ProductWarranty | WarrantySummary[]> {
  const tenant = caller.tenantId;
  if (!tenant || caller.role === "super_admin" || businessType(caller.businessType).id !== "contractor" ||
      !callerCan(caller, WARRANTY_ACTION) ||
      (caller.role === "staff" && Array.isArray(caller.permissions) && !caller.permissions.includes("invoices"))) {
    throw new HttpError(403, "Product warranties are unavailable for this login.");
  }
  const invoice = requiredText(body.invoiceId, "an invoice", 128);
  const scope = await branchScopeFor(sql, caller, branch);
  const head = (await sql.execute(
    `SELECT i.branch_id FROM invoices i WHERE i.id = ? AND i.tenant_id = ? AND i.deleted_at IS NULL
       AND COALESCE(i.is_return, 0) = 0 AND COALESCE(i.is_memorized, 0) = 0 AND COALESCE(i.is_quotation, 0) = 0
       AND COALESCE(i.invoice_type, '') NOT IN ('clinic_visit', 'hospital_surgery')`, [invoice, tenant],
  )).rows[0];
  if (!head || (scope && !scope.accessible.includes(head.branch_id == null ? scope.mainId : String(head.branch_id)))) {
    throw new HttpError(404, "Invoice not found.");
  }
  if (body.action === "list") {
    const { rows } = await sql.execute(
      `SELECT id, purchase_no AS purchaseNo, serial_no AS serialNo, json_extract(details, '$.productName') AS productName
       FROM invoice_warranties WHERE tenant_id = ? AND invoice_id = ? ORDER BY created_at DESC, id DESC`, [tenant, invoice],
    );
    return rows.map((row) => ({
      id: String(row.id), purchaseNo: String(row.purchaseNo), serialNo: String(row.serialNo), productName: String(row.productName),
    }));
  }
  if (body.action === "get") {
    const id = requiredText(body.id, "a warranty", 128);
    const row = (await sql.execute(
      `SELECT purchase_no, details FROM invoice_warranties WHERE tenant_id = ? AND invoice_id = ? AND id = ?`, [tenant, invoice, id],
    )).rows[0];
    if (!row) throw new HttpError(404, "Warranty not found.");
    return { ...(JSON.parse(String(row.details)) as WarrantyDetails), id, purchaseNo: String(row.purchase_no) };
  }
  if (body.action !== "issue") throw new HttpError(400, "Unknown warranty action.");
  const product = requiredText(body.productId, "a product", 128);
  const item = (await sql.execute(
    `SELECT p.name FROM invoice_items i JOIN products p ON p.id = i.product_id AND (p.tenant_id = i.tenant_id OR p.tenant_id IS NULL)
     WHERE i.invoice_id = ? AND i.tenant_id = ? AND i.product_id = ? AND i.deleted_at IS NULL AND i.qty > 0 LIMIT 1`,
    [invoice, tenant, product],
  )).rows[0];
  if (!item) throw new HttpError(400, "Choose a product on this invoice.");

  const start = requiredText(body.start, "a warranty start date", 10);
  const unit = body.unit as WarrantyUnit;
  const period = typeof body.period === "number" ? body.period : NaN;
  const end = WARRANTY_UNITS.includes(unit) ? warrantyEnd(start, period, unit) : null;
  if (!end) throw new HttpError(400, "Enter a valid start date and warranty period.");

  const companyLogo = requiredText(body.companyLogo, "a company logo", Math.ceil(WARRANTY_LOGO_LIMIT / 3) * 4 + 30);
  const logo = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(companyLogo);
  if (!logo || Buffer.byteLength(logo[1], "base64") > WARRANTY_LOGO_LIMIT) {
    throw new HttpError(400, "Upload a PNG, JPEG or WebP logo up to 1 MB.");
  }

  const details: WarrantyDetails = {
    productName: String(item.name),
    dealer: requiredText(body.dealer, "the dealer name", 200),
    statement: requiredText(body.statement, "a warranty statement", 1500),
    companyLogo,
    model: requiredText(body.model, "the model number", 120),
    serialNo: requiredText(body.serialNo, "the serial number", 120),
    period, unit, start, end,
  };
  const id = randomUUID();
  for (let attempt = 0; attempt < 5; attempt++) {
    const purchaseNo = purchaseNumber();
    const { rowsAffected } = await sql.execute(
      `INSERT INTO invoice_warranties (id, tenant_id, invoice_id, product_id, serial_no, purchase_no, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      [id, tenant, invoice, product, details.serialNo, purchaseNo, JSON.stringify(details), new Date().toISOString()],
    );
    if (rowsAffected) return { ...details, id, purchaseNo };
    const existing = (await sql.execute(
      `SELECT id, purchase_no, details FROM invoice_warranties
       WHERE tenant_id = ? AND invoice_id = ? AND product_id = ? AND serial_no = ?`,
      [tenant, invoice, product, details.serialNo],
    )).rows[0];
    if (existing) {
      if (existing.details === JSON.stringify(details)) return { ...details, id: String(existing.id), purchaseNo: String(existing.purchase_no) };
      throw new HttpError(409, "A warranty is already issued for this product and serial number on this invoice.");
    }
  }
  throw new HttpError(503, "Could not assign a purchase number. Try again.");
}
