/** MAVIN.pk's own billing of its tenants (Super Admin > Billing, Settings,
 * Reports): the rules shared by the server and the screens. No database here. */
import { annualPrice, offersAnnual } from "./planPricing";

export const INVOICE_TEMPLATES = [
  { id: "classic", label: "A4 classic", note: "Full page with your details, the tenant's details and bank accounts." },
  { id: "modern", label: "A4 colour band", note: "Full page with a coloured heading and a large amount due." },
  { id: "receipt", label: "80 mm receipt", note: "Narrow slip for a receipt printer." },
] as const;
export type InvoiceTemplate = (typeof INVOICE_TEMPLATES)[number]["id"];

export const PAYMENT_METHODS = ["Cash", "Bank transfer", "JazzCash", "Easypaisa", "Cheque", "Other"] as const;

export interface BillingSettings {
  company: { name: string; address: string; city: string; phone: string; whatsapp: string; email: string; website: string; ntn: string; strn: string };
  bank: { bankName: string; accountTitle: string; accountNo: string; iban: string; jazzcash: string; easypaisa: string };
  invoice: { prefix: string; startNo: number; dueDays: number; taxPct: number; taxLabel: string; template: InvoiceTemplate; terms: string; footer: string };
  alerts: { expiryDays: number };
  messages: { expiring: string; expired: string; payment: string; invoice: string };
}

export const MESSAGE_KINDS = [
  { id: "expiring", label: "Package about to expire" },
  { id: "expired", label: "Package expired" },
  { id: "payment", label: "Payment pending" },
  { id: "invoice", label: "New invoice" },
] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number]["id"];

export const PLACEHOLDERS = ["{owner}", "{business}", "{plan}", "{expiry}", "{days}", "{amount}", "{invoice}", "{due}", "{payment}", "{company}"];

export const DEFAULT_SETTINGS: BillingSettings = {
  company: { name: "MAVIN.pk", address: "", city: "", phone: "", whatsapp: "", email: "", website: "www.mavin.pk", ntn: "", strn: "" },
  bank: { bankName: "", accountTitle: "", accountNo: "", iban: "", jazzcash: "", easypaisa: "" },
  invoice: { prefix: "MVN-", startNo: 1, dueDays: 7, taxPct: 0, taxLabel: "Sales tax", template: "classic", terms: "Please pay by the due date to keep your system running.", footer: "Thank you for using MAVIN.pk." },
  alerts: { expiryDays: 15 },
  messages: {
    expiring: "Assalam o Alaikum {owner},\nThe {plan} package of {business} expires on {expiry} ({days} days left). Please renew it to keep your system running.\n{payment}\nThank you, {company}",
    expired: "Assalam o Alaikum {owner},\nThe {plan} package of {business} expired on {expiry}. Please renew it to continue using your system.\n{payment}\nThank you, {company}",
    payment: "Assalam o Alaikum {owner},\n{amount} is pending on invoice {invoice} for {business} (due {due}). Please pay and send us the receipt.\n{payment}\nThank you, {company}",
    invoice: "Assalam o Alaikum {owner},\nInvoice {invoice} for {business}: {amount}, due {due}.\n{payment}\nThank you, {company}",
  },
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown, fallback: string, max = 200) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) : fallback);
const num = (v: unknown, fallback: number, min: number, max: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
};

/** Saved settings (or anything sent by a screen) made complete and in range. */
export function parseSettings(raw: unknown): BillingSettings {
  const r = obj(raw), d = DEFAULT_SETTINGS;
  const section = <T extends Record<string, string>>(given: unknown, base: T): T =>
    Object.fromEntries(Object.entries(base).map(([k, v]) => [k, text(obj(given)[k], v)])) as T;
  const inv = obj(r.invoice), msg = obj(r.messages);
  const company = section(r.company, d.company);
  return {
    company: { ...company, name: company.name || d.company.name },
    bank: section(r.bank, d.bank),
    invoice: {
      prefix: text(inv.prefix, d.invoice.prefix, 12),
      startNo: Math.round(num(inv.startNo, d.invoice.startNo, 1, 99_999_999)),
      dueDays: Math.round(num(inv.dueDays, d.invoice.dueDays, 0, 365)),
      taxPct: num(inv.taxPct, d.invoice.taxPct, 0, 50),
      taxLabel: text(inv.taxLabel, d.invoice.taxLabel, 40) || d.invoice.taxLabel,
      template: INVOICE_TEMPLATES.some((t) => t.id === inv.template) ? (inv.template as InvoiceTemplate) : d.invoice.template,
      terms: text(inv.terms, d.invoice.terms, 800),
      footer: text(inv.footer, d.invoice.footer, 300),
    },
    alerts: { expiryDays: Math.round(num(obj(r.alerts).expiryDays, d.alerts.expiryDays, 1, 90)) },
    messages: Object.fromEntries(MESSAGE_KINDS.map(({ id }) => [id, text(msg[id], d.messages[id], 900) || d.messages[id]])) as BillingSettings["messages"],
  };
}

// ── Money and dates ───────────────────────────────────────────────────────

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const money = (n: number) => `Rs ${round2(n).toLocaleString("en-PK", { maximumFractionDigits: 2 })}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11-30..." as "30 Nov 2026"; "—" when there is no date. */
export function prettyDate(s: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s ?? "");
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "—";
}
const dayNumber = (ymd: string) => Math.floor(Date.parse(`${ymd.slice(0, 10)}T00:00:00Z`) / 86_400_000);
export const addDays = (ymd: string, days: number) => new Date((dayNumber(ymd) + days) * 86_400_000).toISOString().slice(0, 10);
export const isYmd = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && addDays(s, 0) === s;

/** Whole days from today to the date: 0 today, negative once past. */
export function daysLeft(expiresAt: string | null | undefined, today: string): number | null {
  return expiresAt && /^\d{4}-\d{2}-\d{2}/.test(expiresAt) ? dayNumber(expiresAt) - dayNumber(today) : null;
}

// ── Tenants ───────────────────────────────────────────────────────────────

export interface BillingTenant {
  id: string; name: string; ownerName: string | null; phone: string | null; email: string | null; address: string | null; businessType: string | null;
  planId: string | null; planName: string | null; planPrice: number; planDays: number; annualEnabled: number; annualDiscountPct: number | null;
  status: string; expiresAt: string | null; active: boolean; createdAt: string;
  /** Unpaid amount on pending invoices, and how many there are. */
  pending: number; pendingCount: number; overdue: number;
  /** The last WhatsApp reminder opened for this tenant. */
  remindedAt: string | null;
}

export type ExpiryBucket = "expired" | "week" | "soon" | "ok" | "none" | "inactive";
export const BUCKET_LABEL: Record<ExpiryBucket, string> = { expired: "Expired", week: "Ends within 7 days", soon: "Ending soon", ok: "Running", none: "No expiry date", inactive: "Switched off" };

/** Where a tenant stands on its package; `soonDays` is the Settings warning period. */
export function expiryBucket(t: Pick<BillingTenant, "active" | "expiresAt">, today: string, soonDays: number): ExpiryBucket {
  if (!t.active) return "inactive";
  const left = daysLeft(t.expiresAt, today);
  if (left === null) return "none";
  if (left < 0) return "expired";
  if (left <= Math.min(7, soonDays)) return "week";
  return left <= soonDays ? "soon" : "ok";
}

// ── Invoices ──────────────────────────────────────────────────────────────

export interface InvoiceLine { description: string; qty: number; rate: number }
export interface Totals { subtotal: number; discount: number; taxPct: number; tax: number; total: number }

export function computeTotals(lines: InvoiceLine[], discount: number, taxPct: number): Totals {
  const subtotal = round2(lines.reduce((s, l) => s + round2(l.qty * l.rate), 0));
  const off = round2(Math.max(0, Math.min(subtotal, discount || 0)));
  const pct = Math.max(0, Math.min(50, taxPct || 0));
  const tax = round2(((subtotal - off) * pct) / 100);
  return { subtotal, discount: off, taxPct: pct, tax, total: round2(subtotal - off + tax) };
}

export type Term = "plan" | "year" | "custom";
/** What one invoice for a plan charges, and how far paying it renews. */
export function planCharge(t: Pick<BillingTenant, "planName" | "planPrice" | "planDays" | "annualEnabled" | "annualDiscountPct">, term: Term): { days: number; line: InvoiceLine } | null {
  if (!t.planName) return null;
  const days = t.planDays > 0 ? t.planDays : 30;
  if (term === "year") {
    if (!offersAnnual({ price: t.planPrice, duration_days: days, annual_enabled: t.annualEnabled })) return null;
    const a = annualPrice(t.planPrice, days, t.annualDiscountPct);
    return { days: 365, line: { description: `${t.planName} package — 1 year (${a.pct}% off ${money(a.full)})`, qty: 1, rate: a.price } };
  }
  return { days, line: { description: `${t.planName} package — ${days} days`, qty: 1, rate: round2(t.planPrice) } };
}

export interface PlatformInvoice extends Totals {
  id: string; number: string; tenantId: string; tenantName: string; tenantOwner: string | null; tenantPhone: string | null; tenantEmail: string | null; tenantAddress: string | null;
  issueDate: string; dueDate: string; planName: string | null; renewDays: number; lines: InvoiceLine[]; paid: number; status: "pending" | "paid" | "cancelled";
  notes: string | null; renewedTo: string | null; paidAt: string | null; cancelReason: string | null; createdAt: string;
}
export interface PlatformPayment { id: string; invoiceId: string; tenantId: string; amount: number; method: string; reference: string | null; paidOn: string; note: string | null }

export type InvoiceState = "paid" | "cancelled" | "overdue" | "part" | "pending";
export const STATE_LABEL: Record<InvoiceState, string> = { paid: "Paid", cancelled: "Cancelled", overdue: "Overdue", part: "Part paid", pending: "Pending" };
export function invoiceState(i: Pick<PlatformInvoice, "status" | "paid" | "dueDate">, today: string): InvoiceState {
  if (i.status !== "pending") return i.status;
  if (i.dueDate < today) return "overdue";
  return i.paid > 0 ? "part" : "pending";
}
export const balanceOf = (i: Pick<PlatformInvoice, "status" | "total" | "paid">) => (i.status === "pending" ? round2(i.total - i.paid) : 0);

// ── WhatsApp messages ─────────────────────────────────────────────────────

/** The account lines customers pay into, from Settings. */
export function paymentLines(s: BillingSettings): string {
  const b = s.bank;
  return [
    b.bankName && `Bank: ${b.bankName}`,
    b.accountTitle && `Account title: ${b.accountTitle}`,
    b.accountNo && `Account no: ${b.accountNo}`,
    b.iban && `IBAN: ${b.iban}`,
    b.jazzcash && `JazzCash: ${b.jazzcash}`,
    b.easypaisa && `Easypaisa: ${b.easypaisa}`,
  ].filter(Boolean).join("\n");
}

export function messageFor(
  s: BillingSettings, kind: MessageKind, today: string,
  tenant: { name: string; ownerName?: string | null; planName?: string | null; expiresAt?: string | null },
  invoice?: { number: string; dueDate: string; status: PlatformInvoice["status"]; total: number; paid: number } | null,
): string {
  const left = daysLeft(tenant.expiresAt, today);
  const values: Record<string, string> = {
    "{owner}": tenant.ownerName?.trim() || tenant.name,
    "{business}": tenant.name,
    "{plan}": tenant.planName || "MAVIN",
    "{expiry}": prettyDate(tenant.expiresAt),
    "{days}": left === null ? "—" : String(Math.max(0, left)),
    "{amount}": invoice ? money(invoice.status === "pending" ? invoice.total - invoice.paid : invoice.total) : "—",
    "{invoice}": invoice?.number ?? "—",
    "{due}": prettyDate(invoice?.dueDate),
    "{payment}": paymentLines(s),
    "{company}": s.company.name,
  };
  return s.messages[kind].replace(/\{[a-z]+\}/g, (m) => values[m] ?? m).replace(/\n{2,}/g, "\n").trim();
}
