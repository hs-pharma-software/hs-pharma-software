/** The website pages a login sees in its menu, as paths (the same rules as the app's start-up call). */
import { visibleNavFor } from "../config/navFilter";
import { businessType } from "../config/businessTypes";
import type { NavItem } from "../config/nav";
import type { Caller } from "./sqlPolicy";
import type { Sql } from "./subSupers";

type Row = Record<string, unknown>;

export function allowedModules(tenant: Row, plan: Row | undefined): string[] {
  for (const raw of [tenant.allowed_modules, plan?.allowed_modules]) {
    if (raw == null || raw === "") continue;
    try {
      const v = JSON.parse(String(raw));
      if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
    } catch { /* next */ }
  }
  return [];
}

export async function appMenu(sql: Sql, caller: Caller): Promise<Set<string>> {
  const T = caller.tenantId;
  const tenant = (await sql.execute(`SELECT * FROM tenants WHERE id = ?`, [T])).rows[0] as Row | undefined;
  if (!tenant) return new Set();
  const plan = tenant.subscription_plan_id
    ? ((await sql.execute(`SELECT allowed_modules FROM subscription_plans WHERE id = ?`, [tenant.subscription_plan_id])).rows[0] as Row | undefined)
    : undefined;
  const pra = (await sql.execute(`SELECT value FROM settings WHERE key = ?`, [`${T}::pra_server_managed`])).rows[0]?.value === "true";
  const nav = visibleNavFor(businessType(String(tenant.business_type ?? "")).id, allowedModules(tenant, plan), caller.role === "staff" ? caller.permissions ?? null : null, { pra, eprocurement: Number(tenant.eprocurement_allowed) === 1 });
  const paths = new Set<string>();
  const add = (items: { href: string; children?: unknown }[]) => {
    for (const i of items) {
      paths.add(i.href);
      if (Array.isArray(i.children)) add(i.children as NavItem[]);
    }
  };
  add(nav);
  return paths;
}
