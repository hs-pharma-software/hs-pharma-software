/** Loyalty points. Points are worked out from each customer's paid purchases
 * since the day the programme started, so nothing extra is written at the till
 * and returns take their points back. Only points given away are recorded (one
 * setting per customer), so no change to the database was needed. */
import { dbSelect } from "../db";
import { requireCurrentTenantId } from "../repo/base";
import { getSetting, setSetting } from "../repo/settings";
import { useAuthStore } from "@/store/authStore";
import { familyOf, type Family } from "./family";
import { suitsLoyalty } from "./features";

export interface LoyaltyRules {
  on: boolean;
  /** Rupees spent for one point. */
  rupeesPerPoint: number;
  /** What one point is worth when given back. */
  pointValue: number;
  /** Purchases from this date count. */
  startDate: string;
  /** Points needed before any can be used. */
  minRedeem: number;
}

export const DEFAULT_RULES: LoyaltyRules = { on: false, rupeesPerPoint: 100, pointValue: 1, startDate: "2027-01-01", minRedeem: 50 };

export interface Redemption { at: string; points: number; value: number; by: string; note: string }

export interface Member {
  id: string;
  name: string;
  phone: string | null;
  spent: number;
  bills: number;
  earned: number;
  used: number;
  points: number;
  history: Redemption[];
}

const RULES_KEY = "haseena_loyalty";
const MEMBER_KEY = "haseena_loyalty_used:";

/** Businesses that sell to saved customers. */
const SPEND: Partial<Record<Family, string>> = {
  retail: `SELECT c.id, c.name, c.phone,
      SUM(CASE WHEN i.is_return = 0 THEN COALESCE(i.total, 0) - COALESCE(i.balance, 0) ELSE -(COALESCE(i.total, 0) - COALESCE(i.balance, 0)) END) AS spent, SUM(i.is_return = 0) AS bills
    FROM customers c JOIN invoices i ON i.customer_id = c.id AND i.tenant_id = c.tenant_id
    WHERE c.tenant_id = ? AND c.deleted_at IS NULL AND i.deleted_at IS NULL AND COALESCE(i.is_quotation, 0) = 0 AND COALESCE(i.is_memorized, 0) = 0 AND substr(i.date, 1, 10) >= ?
    GROUP BY c.id`,
  electric: `SELECT c.id, c.name, c.phone,
      SUM(CASE WHEN d.doc_type = 'sale' THEN d.total - d.balance ELSE -(d.total - d.balance) END) AS spent, SUM(d.doc_type = 'sale') AS bills
    FROM customers c JOIN es_docs d ON d.party_id = c.id AND d.tenant_id = c.tenant_id
    WHERE c.tenant_id = ? AND c.deleted_at IS NULL AND d.deleted_at IS NULL AND d.doc_type IN ('sale', 'sale_return') AND substr(d.date, 1, 10) >= ?
    GROUP BY c.id`,
  distributor: `SELECT c.id, c.business_name AS name, c.mobile AS phone,
      SUM(CASE WHEN d.doc_type = 'sale' THEN d.total - d.balance ELSE -(d.total - d.balance) END) AS spent, SUM(d.doc_type = 'sale') AS bills
    FROM dist_customers c JOIN dist_docs d ON d.party_id = c.id AND d.tenant_id = c.tenant_id
    WHERE c.tenant_id = ? AND c.deleted_at IS NULL AND d.deleted_at IS NULL AND d.doc_type IN ('sale', 'sale_return') AND substr(d.date, 1, 10) >= ?
    GROUP BY c.id`,
  // A restaurant's guests are known by their phone number.
  restaurant: `SELECT 'phone:' || customer_phone AS id, MAX(customer_name) AS name, customer_phone AS phone, SUM(paid) AS spent, SUM(refund_of IS NULL) AS bills
    FROM rest_orders WHERE tenant_id = ? AND deleted_at IS NULL AND status <> 'cancelled' AND TRIM(COALESCE(customer_phone, '')) <> '' AND substr(opened_at, 1, 10) >= ?
    GROUP BY customer_phone`,
};

/** Payments received on a customer's account, not against one bill (those are
 * already in the bill's paid amount). */
const LATER: Partial<Record<Family, string>> = {
  retail: `SELECT party_id AS id, SUM(paid_amount) AS paid FROM ledger_adjustments WHERE tenant_id = ? AND deleted_at IS NULL AND party_type = 'customer' AND substr(date, 1, 10) >= ? GROUP BY party_id`,
  electric: `SELECT party_id AS id, SUM(amount) AS paid FROM es_payments WHERE tenant_id = ? AND deleted_at IS NULL AND party_type = 'customer' AND doc_id IS NULL AND substr(date, 1, 10) >= ? GROUP BY party_id`,
  distributor: `SELECT party_id AS id, SUM(amount) AS paid FROM dist_payments WHERE tenant_id = ? AND deleted_at IS NULL AND party_type = 'customer' AND doc_id IS NULL AND substr(date, 1, 10) >= ? GROUP BY party_id`,
};

export const hasLoyalty = (typeId: string): boolean => suitsLoyalty(typeId) && Boolean(SPEND[familyOf(typeId)]);

export const LOYALTY_PAGE: Partial<Record<Family, string>> = {
  retail: "/customers/loyalty", electric: "/electric/loyalty", distributor: "/dist/loyalty", restaurant: "/restaurant/loyalty",
};

const num = (v: unknown, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

export function cleanRules(r: Partial<LoyaltyRules> | null): LoyaltyRules {
  return {
    on: Boolean(r?.on),
    rupeesPerPoint: Math.max(1, num(r?.rupeesPerPoint, DEFAULT_RULES.rupeesPerPoint)),
    pointValue: Math.max(0.01, num(r?.pointValue, DEFAULT_RULES.pointValue)),
    startDate: /^\d{4}-\d{2}-\d{2}$/.test(r?.startDate ?? "") ? r!.startDate! : DEFAULT_RULES.startDate,
    minRedeem: Math.max(1, Math.floor(num(r?.minRedeem, DEFAULT_RULES.minRedeem))),
  };
}

const parse = <T,>(text: string | null, fallback: T): T => { try { return text ? (JSON.parse(text) as T) : fallback; } catch { return fallback; } };

export async function loadRules(): Promise<LoyaltyRules> {
  return cleanRules(parse<Partial<LoyaltyRules> | null>(await getSetting(RULES_KEY), null));
}

export async function saveRules(rules: LoyaltyRules): Promise<LoyaltyRules> {
  const user = useAuthStore.getState().currentUser;
  if (user?.role === "staff") throw new Error("Only the owner changes the loyalty rules.");
  const clean = cleanRules(rules);
  await setSetting(RULES_KEY, JSON.stringify(clean));
  return clean;
}

async function redemptions(tenantId: string): Promise<Map<string, Redemption[]>> {
  const prefix = `${tenantId}::${MEMBER_KEY}`;
  const rows = await dbSelect<{ key: string; value: string }>(`SELECT key, value FROM settings WHERE substr(key, 1, ${prefix.length}) = ?`, [prefix]);
  return new Map(rows.map((r) => [r.key.slice(prefix.length), parse<Redemption[]>(r.value, [])]));
}

export function member(row: { id: string; name: string | null; phone: string | null; spent: number | null; bills: number | null }, history: Redemption[], rules: LoyaltyRules): Member {
  const spent = Math.max(0, num(row.spent));
  const earned = Math.floor(spent / rules.rupeesPerPoint + 1e-9);
  const used = history.reduce((s, h) => s + num(h.points), 0);
  return { id: row.id, name: row.name?.trim() || row.phone || "Unnamed", phone: row.phone, spent, bills: num(row.bills), earned, used, points: earned - used, history };
}

export async function members(typeId: string, rules: LoyaltyRules): Promise<Member[]> {
  const sql = SPEND[familyOf(typeId)];
  if (!sql || !hasLoyalty(typeId)) return [];
  const t = requireCurrentTenantId();
  const later = LATER[familyOf(typeId)];
  const [rows, used, paid] = await Promise.all([
    dbSelect<Parameters<typeof member>[0]>(sql, [t, rules.startDate]),
    redemptions(t),
    later ? dbSelect<{ id: string; paid: number }>(later, [t, rules.startDate]) : Promise.resolve([] as { id: string; paid: number }[]),
  ]);
  const onAccount = new Map(paid.map((p) => [p.id, num(p.paid)]));
  return rows.map((r) => member({ ...r, spent: num(r.spent) + (onAccount.get(r.id) ?? 0) }, used.get(r.id) ?? [], rules)).filter((m) => m.earned > 0 || m.used > 0).sort((a, b) => b.points - a.points || b.spent - a.spent);
}

/** Gives a customer's points back as money off. The balance is read again
 * first, so points already used elsewhere cannot be used twice. */
export async function redeem(typeId: string, memberId: string, points: number, note = ""): Promise<{ member: Member; value: number }> {
  const rules = await loadRules();
  if (!rules.on) throw new Error("Loyalty points are switched off.");
  const m = (await members(typeId, rules)).find((x) => x.id === memberId);
  if (!m) throw new Error("This customer has no points.");
  const take = Math.floor(points);
  if (!(take > 0)) throw new Error("Enter how many points to use.");
  if (take < rules.minRedeem) throw new Error(`Use at least ${rules.minRedeem} points.`);
  if (take > m.points) throw new Error(`Only ${m.points} points are available.`);
  const value = Math.round(take * rules.pointValue * 100) / 100;
  const user = useAuthStore.getState().currentUser;
  const history = [...m.history, { at: new Date().toISOString(), points: take, value, by: user?.displayName || user?.username || "user", note: note.trim() }];
  await setSetting(`${MEMBER_KEY}${memberId}`, JSON.stringify(history));
  return { member: { ...m, used: m.used + take, points: m.points - take, history }, value };
}
