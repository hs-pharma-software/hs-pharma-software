import { tenantAllows } from "../lib/tenantFeatures";
import { hasQuotedNames, maskSql } from "./tenantScope";
/** What the browser may ask the database to do through /api/db. The app
 * sends parameterized statements; the server refuses anything that is not
 * plain data access by a logged-in user: schema changes, several statements
 * in one, unknown tables, password columns, and writes reserved for the
 * Super Admin. (Tenant isolation of rows is a further step.) */

export type Verb = "select" | "insert" | "update" | "delete" | "other";

export interface Analysis {
  verb: Verb;
  /** Tables read or written (CTE names and table-valued functions excluded). */
  tables: string[];
  /** More than one statement in the text. */
  multiple: boolean;
  /** Mentions a password column. */
  touchesPassword: boolean;
  /** Writes a customer's extra-discount switch. */
  touchesExtraDiscount?: boolean;
  /** Names a table or column with quotes or brackets (refused: the scoping cannot read it safely). */
  quotedNames?: boolean;
  /** The SQL text (comments and string contents blanked) for the column-level checks. */
  masked?: string;
}

/** Removes string literals, quoted identifiers' quotes and comments, so
 * keywords are only matched in real SQL. */
function strip(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"([A-Za-z_][A-Za-z0-9_]*)"/g, "$1")
    .replace(/`([A-Za-z_][A-Za-z0-9_]*)`/g, "$1")
    .replace(/\[([A-Za-z_][A-Za-z0-9_]*)\]/g, "$1");
}

const TABLE_FUNCTIONS = new Set(["pragma_table_info", "json_each", "json_tree"]);

export function analyzeSql(sql: string): Analysis {
  const s = strip(sql).trim();
  const body = s.replace(/;\s*$/, "");
  const multiple = /;/.test(body);
  const first = (/^\s*([A-Za-z]+)/.exec(body)?.[1] ?? "").toUpperCase();
  let verb: Verb = "other";
  if (first === "SELECT" || first === "VALUES") verb = "select";
  else if (first === "INSERT" || first === "REPLACE") verb = "insert";
  else if (first === "UPDATE") verb = "update";
  else if (first === "DELETE") verb = "delete";
  else if (first === "WITH") {
    // A CTE in front of a write is that write.
    const tail = body.replace(/\([^()]*\)/g, "()");
    verb = /\bDELETE\s+FROM\b/i.test(tail) ? "delete" : /\bUPDATE\b/i.test(tail) ? "update" : /\bINSERT\b/i.test(tail) ? "insert" : "select";
  }
  const ctes = new Set<string>();
  for (const m of body.matchAll(/(?:\bWITH\s+(?:RECURSIVE\s+)?|,\s*)([A-Za-z_][A-Za-z0-9_]*)\s*(?:\([^)]*\))?\s+AS\s*\(/gi)) ctes.add(m[1].toLowerCase());
  const tables = new Set<string>();
  for (const m of body.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE|TABLE)\s+([A-Za-z_][A-Za-z0-9_]*)(\s*\()?/gi)) {
    const name = m[1].toLowerCase();
    if (m[2] && TABLE_FUNCTIONS.has(name)) continue;
    if (ctes.has(name)) continue;
    if (["select", "values", "set", "where", "only"].includes(name)) continue;
    tables.add(name);
  }
  return {
    quotedNames: hasQuotedNames(sql), masked: maskSql(sql),
    verb, tables: [...tables], multiple, touchesPassword: /\bpassword_(hash|salt)\b/i.test(body),
    touchesExtraDiscount: verb !== "select" && tables.has("customers") && /\bextra_discount\b/i.test(body),
  };
}

export interface Caller {
  userId: string;
  role: "super_admin" | "owner" | "staff";
  tenantId: string | null;
  /** Staff module permissions; null = full access. */
  permissions?: string[] | null;
  businessType?: string | null;
  /** Pharmacies this hospital / clinic has linked (their products are readable). */
  linkedPharmacies?: string[];
  /** Staff action list (lib/actionPermissions.ts: denied keys, "+key" for opt-in ones). */
  actions?: string[];
  /** Actions the Super Admin turned off for the whole business. */
  tenantDeniedActions?: string[];
  /** A Sub Super (software distributor): no business, only the Sub Super workspace. */
  platformRole?: "distributor" | "vendor";
}

/** Writes to these tables are an action that needs its permission. */
export const TABLE_ACTIONS: Record<string, string> = { financial_closings: "finance.close" };
/** Opt-in actions: staff have them only when ticked ("+key"). Same list as lib/actionPermissions.ts. */
const OPT_IN_ACTIONS = new Set(["invoice.fbr_submit", "invoice.refund", "invoice.purchase_rate", "data.export", "data.restore", "finance.close", "memorized.edit", "memorized.delete", "memorized.convert", "payments.refund", "customer.extra_discount"]);

/** Whether the caller may perform an action (same rule as lib/actionPermissions.ts can()). */
export function callerCan(caller: Caller, action: string): boolean {
  if (caller.role === "super_admin") return true;
  if (!tenantAllows(caller.tenantDeniedActions, action)) return false;
  if (caller.role !== "staff") return true;
  const list = caller.actions ?? [];
  return OPT_IN_ACTIONS.has(action) ? list.includes(`+${action}`) : !list.includes(action);
}

/** Only the Super Admin changes tenants and subscription plans (Admin screens). */
const SUPER_ADMIN_WRITES = new Set(["tenants", "subscription_plans"]);
/** A clinic's pharmacy link is made with the pharmacy's consent, by token,
 * through /api/link/verify only (lib/businessLink.ts). */
const LINK_ONLY_WRITES = new Set(["clinic_pharmacy_link"]);
/** Logins are created and passwords changed through /api/auth only. */
const AUTH_ONLY_WRITES = new Set(["users"]);
/** Device-only tables and internal tables are never reached from the browser.
 * vendor_portal_logins (which supplier a vendor login is) is kept by the
 * server's Vendor Logins route only (src/server/vendorPortal.ts). */
const NEVER = new Set(["local_secrets", "local_assets", "sqlite_master", "sqlite_schema", "sqlite_sequence", "server_audit_log", "invoice_warranties", "password_resets", "vendor_portal_logins", "product_merges", "product_duplicate_dismissals", "catalog_prices", "catalog_price_proposals", "catalog_price_responses", "catalog_change_requests", "platform_settings", "platform_invoices", "platform_payments", "platform_reminders"]);
/** A vendor's quoted rates are written by the vendor, through the vendor portal only:
 * the hospital reads them but cannot change what a vendor quoted. */
const VENDOR_ONLY_WRITES = new Set(["hospital_rfq_quotes"]);

/** Staff HR records (MSDS HRM): HR has them in full, the quality team reads
 * them for the self-assessment, and everyone else sees only their own. */
export const HR_PERSONAL_TABLES = ["hospital_appraisals", "hospital_staff_credentials", "hospital_staff_training"];
/** What staff may change on their own HR record: acknowledging an appraisal. */
export const OWN_RECORD_COLUMNS: Record<string, string[]> = { hospital_appraisals: ["status", "acknowledged_at", "staff_comments", "updated_at"] };

export type HrAccess = "full" | "read" | "own";
export function hrAccess(caller: Caller): HrAccess {
  if (caller.role !== "staff" || !Array.isArray(caller.permissions)) return "full";
  if (caller.permissions.includes("hospital_hr")) return "full";
  return caller.permissions.includes("hospital_quality") ? "read" : "own";
}

/** Row limits for the statement rewrite (tenantScope.ts); undefined = none. */
export function personalScope(caller: Caller): { userId: string; readOwnOnly: string[]; writeOwnOnly: Record<string, string[]> } | undefined {
  const access = hrAccess(caller);
  if (access === "full") return undefined;
  return { userId: caller.userId, readOwnOnly: access === "own" ? HR_PERSONAL_TABLES : [], writeOwnOnly: OWN_RECORD_COLUMNS };
}

export type Decision = { ok: true } | { ok: false; reason: string };

// ── Pharmacy staff permissions, enforced here as well as in the screens ──

/** Purchase records: read by staff with Purchase, Suppliers or Reports; written with Purchase. */
const PURCHASE_TABLES = new Set(["purchases", "purchase_items"]);
const PURCHASE_READ_MODULES = ["purchase", "suppliers", "reports"];
/** Tables carrying a cost (purchase price) the billing screens also read. */
const COST_TABLES = new Set(["product_batches", "invoice_items"]);
const staffWith = (c: Caller) => c.role === "staff" && Array.isArray(c.permissions);
const hasModule = (c: Caller, keys: string[]) => !staffWith(c) || keys.some((k) => c.permissions!.includes(k));

/** Purchase prices are hidden from this login: staff without the Purchase or
 * Reports section and without "See purchase rate while billing". The server
 * removes purchase_price from its answers and fills a sale line's cost itself. */
export function costHidden(c: Caller): boolean {
  if (!staffWith(c)) return false;
  if (hasModule(c, ["purchase", "reports"])) return false;
  return !callerCan(c, "invoice.purchase_rate");
}

/** For a login without purchase prices: purchase_price may only be a plain top-level
 * output column (removed from the answer), never used in an expression, filter,
 * subquery, union, renamed CTE or ordinal sort, so it cannot be read back another way. */
function costReadable(a: Analysis): Decision {
  const m = a.masked ?? "";
  const readsCost = a.tables.some((t) => COST_TABLES.has(t));
  const mentions = [...m.matchAll(/\bpurchase_price\b/gi)];
  if (!readsCost && !mentions.length) return { ok: true };
  const deny = { ok: false as const, reason: "Purchase prices are not available to your login. Ask the owner for \"See purchase rate while billing\"." };
  if (a.verb !== "select") {
    // Inserting a sale line or a batch may name the column (the server sets the sale line's cost).
    return a.verb === "insert" || !mentions.length ? { ok: true } : deny;
  }
  if (readsCost && (/\b(UNION|INTERSECT|EXCEPT)\b/i.test(m) || /\bWITH\s+(?:RECURSIVE\s+)?[A-Za-z_][A-Za-z0-9_]*\s*\(/i.test(m) || /\bBY\s+\d/i.test(m))) return deny;
  for (const x of mentions) {
    const at = x.index!;
    let depth = 0;
    for (let i = 0; i < at; i++) depth += m[i] === "(" ? 1 : m[i] === ")" ? -1 : 0;
    const before = m.slice(0, at);
    const after = m.slice(at + x[0].length);
    const plainItem = depth === 0 && /(?:\bSELECT(?:\s+DISTINCT)?|,)\s*(?:[A-Za-z_][A-Za-z0-9_]*\.)?$/i.test(before) && /^\s*(?:,|FROM\b)/i.test(after);
    if (!plainItem) return deny;
  }
  return { ok: true };
}

/** Pharmacy rules for staff: purchases, purchase prices, deleting invoices. */
function pharmacyStaffRules(a: Analysis, caller: Caller): Decision {
  if (!staffWith(caller)) return { ok: true };
  if (a.tables.some((t) => PURCHASE_TABLES.has(t))) {
    if (a.verb === "select" ? !hasModule(caller, PURCHASE_READ_MODULES) : !hasModule(caller, ["purchase"])) {
      return { ok: false, reason: "Your login has no access to purchases. Ask the owner." };
    }
  }
  // Invoices are deleted by marking them deleted (checked with their rows in db.ts); a hard delete is never a staff action.
  if (a.verb === "delete" && a.tables.some((t) => t === "invoices" || t === "invoice_items")) {
    return { ok: false, reason: "You don't have permission for this action. Ask the owner (or the administrator) to allow it." };
  }
  if (costHidden(caller)) return costReadable(a);
  return { ok: true };
}

/** Whether a caller may run this statement. `knownTables` is the database's own table list. */
export function authorize(a: Analysis, caller: Caller, knownTables: Set<string>): Decision {
  if (a.multiple) return { ok: false, reason: "Send one statement at a time." };
  if (a.quotedNames && caller.role !== "super_admin") return { ok: false, reason: "Quoted or bracketed names are not accepted. Use plain table and column names." };
  if (a.verb === "other") return { ok: false, reason: "Schema changes run only from the migration script." };
  if (a.touchesPassword) return { ok: false, reason: "Passwords are checked and changed by the server only." };
  for (const t of a.tables) {
    if (NEVER.has(t) || t.startsWith("sqlite_")) return { ok: false, reason: `Table ${t} is not available.` };
    // Website and online store data (entitlements, orders, prescriptions) go through /api/web only.
    if (t.startsWith("web_")) return { ok: false, reason: "Website data is managed from Settings > Website." };
    if (t.startsWith("mail_")) return { ok: false, reason: "Mail is managed from Super Admin > Mail." };
    // Server-only records (device secrets, payment and FBR credentials, FBR submissions): only their own APIs reach them.
    if (t.startsWith("offline_")) return { ok: false, reason: "Offline devices are managed from Settings > Offline desktop." };
    if (t.startsWith("payment_")) return { ok: false, reason: "Online payments are managed from Settings > Online payments." };
    if (t.startsWith("fbr_")) return { ok: false, reason: "FBR records are managed through MAVIN's FBR service." };
    if (t.startsWith("pra_")) return { ok: false, reason: "PRA records are managed through MAVIN's PRA service." };
    // eProcurement's shared vendor directory and item list (all hospitals): through its own API only.
    if (t.startsWith("ep_")) return { ok: false, reason: "The eProcurement directory is reached through eProcurement only." };
    if (!knownTables.has(t)) return { ok: false, reason: `Unknown table ${t}.` };
  }
  // Hospital records are for logins with a hospital section (a pharmacy cashier's login has none).
  if (caller.role === "staff" && Array.isArray(caller.permissions) && a.tables.some((t) => t.startsWith("hospital_") || t.startsWith("radiology_"))
      && !caller.permissions.some((p) => p.startsWith("hospital_"))) {
    return { ok: false, reason: "Your login has no access to hospital records." };
  }
  const pharmacy = pharmacyStaffRules(a, caller);
  if (!pharmacy.ok) return pharmacy;
  if (a.verb !== "select") {
    const access = hrAccess(caller);
    for (const t of a.tables) {
      if (!HR_PERSONAL_TABLES.includes(t) || access === "full") continue;
      // The quality team records training; staff acknowledge their own appraisal (columns and row checked by the rewrite).
      if (access === "read" && t === "hospital_staff_training") continue;
      if (a.verb === "update" && OWN_RECORD_COLUMNS[t]) continue;
      return { ok: false, reason: "Staff HR records are changed by HR." };
    }
    // A customer's extra discount is switched by the owner, or staff given that permission.
    if (a.touchesExtraDiscount && !callerCan(caller, "customer.extra_discount")) return { ok: false, reason: "Only the owner (or staff allowed to) can turn a customer's extra discount on or off." };
    for (const t of a.tables) {
      if (TABLE_ACTIONS[t] && !callerCan(caller, TABLE_ACTIONS[t])) return { ok: false, reason: "You don't have permission for this action. Ask the owner (or the administrator) to allow it." };
      if (SUPER_ADMIN_WRITES.has(t) && caller.role !== "super_admin") return { ok: false, reason: "Only the Super Admin changes tenants and plans." };
      if (LINK_ONLY_WRITES.has(t) && caller.role !== "super_admin") return { ok: false, reason: "A pharmacy is linked by token: the pharmacy enters the clinic's token in its settings." };
      if (VENDOR_ONLY_WRITES.has(t) && caller.role !== "super_admin") return { ok: false, reason: "Rates are quoted by the vendors themselves, in the vendor portal." };
      // Profile fields (name, permissions, active) are edited by owners / Super Admin; passwords are blocked above.
      if (AUTH_ONLY_WRITES.has(t) && caller.role === "staff") return { ok: false, reason: "Only the owner manages logins." };
    }
  }
  return { ok: true };
}

/** Columns never returned to the browser. */
export const HIDDEN_COLUMNS = new Set(["password_hash", "password_salt", "api_key_hash"]);
