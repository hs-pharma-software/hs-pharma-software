/** Premium campaigns: Super Admin names one and sets a monthly target for customers and for shops.
 * Customers invite friends with their user ID; shops give customers the shop code. Reaching the target in a
 * calendar month makes the customer or shop premium until the month ends. Super Admin can also mark anyone premium. */
import { requirePlatform } from "./auth.ts";
import type { Session } from "./auth.ts";
import type { Db } from "./db.ts";
import { audit, bad, missing, shortCode, text, uuid, whole } from "./util.ts";
import { randomUUID } from "node:crypto";

type Q = Pick<Db, "query">;

/** What a level can unlock. Customers can have all of these; shops the first two. */
export const PDF_TOOLS = ["merge", "split", "organize", "compress", "convert", "ocr", "crop", "sign", "watermark", "numbers", "forms", "protect", "unlock", "link", "html", "pictures", "compress-jpg", "convert-jpg"];
export const UNLOCKS = [
  { key: "no_logo", label: "No PrintLey logo on prints", shops: true },
  { key: "gold", label: "Gold card and crown on the name", shops: true },
  ...PDF_TOOLS.map((key) => ({ key, label: `PDF tool: ${key}`, shops: false })),
];

export interface Level {
  at: number;
  unlock: string[];
}

export interface Campaign {
  id: string;
  name: string;
  active: boolean;
  customer_levels: Level[];
  shop_levels: Level[];
  count_when: "signup" | "first_print";
  starts_at: string;
  ends_at: string | null;
}

function levelsOf(input: unknown, label: string, shop: boolean): Level[] {
  if (!Array.isArray(input) || input.length > 12) throw bad(`${label}: add between 1 and 12 levels.`);
  const allowed = new Set(UNLOCKS.filter((u) => !shop || u.shops).map((u) => u.key));
  let last = 0;
  const out = input.map((raw: any) => {
    const at = whole(raw?.at, `${label} level`, 1, 100000);
    if (at <= last) throw bad(`${label}: each level needs more than the one before.`);
    last = at;
    const unlock = Array.isArray(raw?.unlock) ? [...new Set(raw.unlock.map(String))] : [];
    if (unlock.some((k) => !allowed.has(k as string))) throw bad(`${label}: one of the unlocks is not available.`);
    return { at, unlock: unlock as string[] };
  });
  if (!out.length) throw bad(`${label}: add at least one level.`);
  return out;
}

export async function listCampaigns(db: Db, s: Session) {
  requirePlatform(s, "operations", "finance", "support");
  const campaigns = await db.query("SELECT id, name, active, customer_levels, shop_levels, count_when, starts_at, ends_at, created_at FROM campaigns ORDER BY created_at DESC");
  return { campaigns, unlocks: UNLOCKS };
}

export async function saveCampaign(db: Db, s: Session, input: any, id?: string) {
  requirePlatform(s, "operations");
  const name = text(input?.name, "Campaign name", { max: 80 });
  const customerLevels = levelsOf(input?.customerLevels, "Customers", false);
  const shopLevels = levelsOf(input?.shopLevels, "Shops", true);
  const countWhen = input?.countWhen === "first_print" ? "first_print" : "signup";
  const active = input?.active !== false;
  const endsAt = typeof input?.endsAt === "string" && input.endsAt ? new Date(input.endsAt) : null;
  if (endsAt && Number.isNaN(endsAt.getTime())) throw bad("The end date isn't right.");
  const key = id ? uuid(id, "Campaign") : randomUUID();
  await db.tx(async (q) => {
    // One campaign runs at a time.
    if (active) await q.query("UPDATE campaigns SET active=false WHERE id<>$1", [key]);
    if (id) {
      const rows = await q.query("UPDATE campaigns SET name=$2, customer_levels=$3::jsonb, shop_levels=$4::jsonb, count_when=$5, active=$6, ends_at=$7 WHERE id=$1 RETURNING id", [key, name, JSON.stringify(customerLevels), JSON.stringify(shopLevels), countWhen, active, endsAt]);
      if (!rows.length) throw missing("That campaign");
    } else {
      await q.query("INSERT INTO campaigns (id, name, customer_levels, shop_levels, count_when, active, ends_at) VALUES ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7)", [key, name, JSON.stringify(customerLevels), JSON.stringify(shopLevels), countWhen, active, endsAt]);
    }
  });
  await audit(db, null, s.userId, id ? "campaign.edit" : "campaign.create", key);
  return { id: key };
}

/** The campaign that is running now: switched on, started, and not past its end date. */
export async function activeCampaign(q: Q): Promise<Campaign | null> {
  const [c] = await q.query<Campaign>("SELECT id, name, active, customer_levels, shop_levels, count_when, starts_at, ends_at FROM campaigns WHERE active AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now()) ORDER BY created_at DESC LIMIT 1");
  return c ?? null;
}

/** A shop's code, made the first time it is needed. Customers type it as their invite code. */
export async function shopCodeOf(q: Q, tenantId: string): Promise<string> {
  const [t] = await q.query<{ shop_code: string | null }>("SELECT shop_code FROM tenants WHERE id=$1", [tenantId]);
  if (!t) throw missing("That shop");
  if (t.shop_code) return t.shop_code;
  for (;;) {
    const code = `SH-${shortCode(5)}`;
    const rows = await q.query("UPDATE tenants SET shop_code=$2 WHERE id=$1 AND shop_code IS NULL AND NOT EXISTS (SELECT 1 FROM tenants WHERE shop_code=$2) RETURNING shop_code", [tenantId, code]);
    if (rows.length) return code;
    const [again] = await q.query<{ shop_code: string | null }>("SELECT shop_code FROM tenants WHERE id=$1", [tenantId]);
    if (again?.shop_code) return again.shop_code;
  }
}

/** Friends (or customers) brought in by month since the campaign began, by the campaign's counting rule. */
async function monthlyCounts(q: Q, kind: "customer" | "shop", id: string, c: Campaign): Promise<Map<string, number>> {
  const column = kind === "customer" ? "referred_by" : "referred_shop";
  // The day a friend counts: when they signed up, or when they first paid for a print.
  const day = c.count_when === "first_print" ? "(SELECT min(o.created_at) FROM orders o WHERE o.customer_id=c.id AND o.pay_state='paid')" : "c.created_at";
  const rows = await q.query<{ m: string; n: number }>(
    `SELECT to_char(date_trunc('month', d), 'YYYY-MM') AS m, count(*)::int AS n
     FROM (SELECT ${day} AS d FROM customers c WHERE c.${column}=$1) x WHERE d IS NOT NULL AND d >= $2 GROUP BY 1`,
    [id, c.starts_at],
  );
  return new Map(rows.map((r) => [r.m, r.n]));
}

const monthKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;

/** This month's count: new people this month, plus what was left over above the top level in earlier months of the campaign. */
export function countWithCarry(byMonth: Map<string, number>, start: Date, now: Date, top: number): { done: number; carried: number } {
  let carry = 0;
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
  const last = monthKey(now);
  for (;;) {
    const key = monthKey(cursor);
    const total = carry + (byMonth.get(key) ?? 0);
    if (key === last) return { done: total, carried: carry };
    carry = Math.max(0, total - top);
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
}

export interface Standing {
  /** No PrintLey logo on prints. */
  premium: boolean;
  /** Gold card and crown. */
  crown: boolean;
  manual: boolean;
  /** Everything unlocked so far (tool names and "no_logo" / "gold"). */
  unlocked: string[];
  campaign: { name: string; done: number; level: number; levels: { at: number; unlock: string[]; reached: boolean }[]; next: number | null; left: number; carried: number; endsAt: string | null; line: string } | null;
}

const ALL = UNLOCKS.map((u) => u.key);
const nice = (key: string) => UNLOCKS.find((u) => u.key === key)?.label.replace(/^PDF tool: /, "") ?? key;

/** What a customer or shop has unlocked (marked by Super Admin, or by the campaign levels this month) and how near the next level is. */
export async function standing(q: Q, kind: "customer" | "shop", id: string): Promise<Standing> {
  const table = kind === "customer" ? "customers" : "tenants";
  const [row] = await q.query<{ premium_at: string | null }>(`SELECT premium_at FROM ${table} WHERE id=$1`, [id]);
  const manual = !!row?.premium_at;
  const c = await activeCampaign(q);
  const levels = c ? (kind === "customer" ? c.customer_levels : c.shop_levels) : [];
  if (!c || !levels.length) return { premium: manual, crown: manual, manual, unlocked: manual ? ALL : [], campaign: null };
  const top = levels[levels.length - 1].at;
  const { done, carried } = countWithCarry(await monthlyCounts(q, kind, id, c), new Date(c.starts_at), new Date(), top);
  const reached = levels.filter((l) => done >= l.at);
  const unlocked = manual ? ALL : [...new Set(reached.flatMap((l) => l.unlock))];
  const nextLevel = levels.find((l) => done < l.at) ?? null;
  const who = kind === "customer" ? "friends" : "customers";
  const left = nextLevel ? nextLevel.at - done : 0;
  const adds = nextLevel?.unlock.length ? ` It unlocks ${nextLevel.unlock.map(nice).join(", ")}.` : "";
  const line = manual
    ? `You are a premium ${kind}. Thank you!`
    : !nextLevel
      ? `Top level reached! Anyone more you bring counts towards next month${c.ends_at ? ", until the campaign ends" : ""}.`
      : left <= 2
        ? `Almost there! Only ${left} more ${left === 1 ? who.replace(/s$/, "") : who} for level ${levels.indexOf(nextLevel) + 1}.${adds}`
        : `${done} of ${nextLevel.at} ${who} this month for level ${levels.indexOf(nextLevel) + 1}.${adds}`;
  return {
    premium: manual || unlocked.includes("no_logo"),
    crown: manual || unlocked.includes("gold"),
    manual,
    unlocked,
    campaign: { name: c.name, done, level: reached.length, levels: levels.map((l) => ({ ...l, reached: done >= l.at })), next: nextLevel?.at ?? null, left, carried, endsAt: c.ends_at, line },
  };
}

export async function setShopPremium(db: Db, s: Session, tenantId: string, input: any) {
  requirePlatform(s, "operations");
  const id = uuid(tenantId, "Shop");
  const on = input?.premium === true;
  const rows = await db.query("UPDATE tenants SET premium_at = CASE WHEN $2 THEN coalesce(premium_at, now()) END WHERE id=$1 RETURNING id", [id, on]);
  if (!rows.length) throw missing("That shop");
  await audit(db, id, s.userId, on ? "shop.premium_on" : "shop.premium_off", id);
}

/** Reads the code a customer typed at sign-up: a customer's user ID, or a shop's code. */
export async function inviter(q: Q, raw: string): Promise<{ customer: string | null; shop: string | null }> {
  if (!raw) return { customer: null, shop: null };
  if (/^SH-?/.test(raw)) {
    const code = `SH-${raw.replace(/^SH-?/, "")}`;
    const [t] = await q.query<{ id: string }>("SELECT id FROM tenants WHERE shop_code=$1", [code]);
    if (!t) throw bad("That invite code isn't right. Check it or leave it empty.", "bad_invite");
    return { customer: null, shop: t.id };
  }
  const [row] = await q.query<{ id: string }>("SELECT id FROM customers WHERE public_id=$1", [`PL-${raw.replace(/^PL-?/, "")}`]);
  if (!row) throw bad("That invite code isn't right. Check it or leave it empty.", "bad_invite");
  return { customer: row.id, shop: null };
}
