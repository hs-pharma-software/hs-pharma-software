/** Runs the website's own data functions (src/lib/repo/*: hospital, clinic,
 * lab, radiology) for one request of the Android app. Inside `inWebsite` they
 * see this request's login (not the server's shared one) and a database that
 * does what /api/db does: every statement through the policy check and the
 * business / branch rewrite, with the same invoice-delete guard, hidden
 * columns and audit log. The business's clock (Pakistan) gives the day. */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { provideServerHere, type ServerHere } from "../../lib/serverHere.ts";
import { useAuthStore, type SessionTenant, type SessionUser } from "../../store/authStore.ts";
import { checkStatements, guardInvoiceDeletes, COST_COLUMNS, HttpError } from "../db";
import { BUSINESS_TIMEZONE } from "../subSupers";
import { costHidden, HIDDEN_COLUMNS } from "../sqlPolicy";
import type { Execute, ScreenEnv } from "./engine";

interface Request { here: ServerHere; user: SessionUser; tenant: SessionTenant }

const store = new AsyncLocalStorage<Request>();

// The shared login of this process is never used for a request: ask the request's own.
provideServerHere(() => store.getStore()?.here);
const own = useAuthStore.getState;
useAuthStore.getState = () => {
  const r = store.getStore();
  return r ? ({ ...own(), currentUser: r.user, currentTenant: r.tenant }) : own();
};

const arg = (v: unknown) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v);
const wall = (d: Date) => new Date(d.toLocaleString("en-US", { timeZone: BUSINESS_TIMEZONE }));

async function session(env: ScreenEnv): Promise<{ user: SessionUser; tenant: SessionTenant }> {
  const c = env.caller;
  if (!c.tenantId) throw new HttpError(403, "This login is not attached to a business.");
  const u = (await env.sql.execute(`SELECT username, display_name FROM users WHERE id = ? AND tenant_id = ?`, [c.userId, c.tenantId])).rows[0];
  const t = (await env.sql.execute(`SELECT name, eprocurement_allowed FROM tenants WHERE id = ?`, [c.tenantId])).rows[0];
  return {
    user: {
      id: c.userId, username: String(u?.username ?? ""), displayName: u?.display_name == null ? null : String(u.display_name), role: c.role,
      tenantId: c.tenantId, permissions: c.permissions ?? null, deniedActions: c.actions ?? [],
    },
    tenant: {
      id: c.tenantId, name: String(t?.name ?? ""), subscriptionStatus: "active", subscriptionExpiresAt: null, allowedModules: [], maxStaffLogins: 0,
      maxInvoicesPerMonth: null, mrpDiscountPct: 0, sourceTenantId: null, deniedActions: c.tenantDeniedActions ?? [], businessType: c.businessType ?? null, eprocurementAllowed: Number(t?.eprocurement_allowed) === 1,
    },
  };
}

/** The website's database for this request, over `x` (a transaction, or the plain connection for reads). */
function databaseOver(env: ScreenEnv, x: Execute): ServerHere {
  const hide = costHidden(env.caller) ? COST_COLUMNS : null;
  // One statement at a time: a transaction takes them in order.
  let queue: Promise<unknown> = Promise.resolve();
  const turn = <T,>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  };
  const run = (sql: string, params: unknown[]) =>
    turn(async () => {
      const checked = checkStatements(env.caller, [{ sql, args: params }], env.schema.names, env.schema.schema, env.branch);
      await guardInvoiceDeletes(env.caller, checked, env.schema.schema, env.branch, async (q, a) => Number((await x.execute(q, a.map(arg))).rows[0]?.n ?? 0));
      const [one] = checked;
      const r = await x.execute(one.sql, params.map(arg));
      if (one.a.verb !== "select") {
        await x.execute(
          `INSERT INTO server_audit_log (id, user_id, tenant_id, role, verb, tables, statement, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
          [randomUUID(), env.caller.userId, env.caller.tenantId, env.caller.role, one.a.verb, one.a.tables.join(","), sql.slice(0, 500), new Date().toISOString()],
        ).catch(() => undefined);
      }
      return r;
    });
  return {
    async select(sql, params) {
      const r = await run(sql, params);
      return r.rows.map((row) => {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) if (!HIDDEN_COLUMNS.has(k.toLowerCase()) && !hide?.has(k.toLowerCase())) out[k] = v;
        return out;
      });
    },
    async execute(sql, params) {
      return { rowsAffected: (await run(sql, params)).rowsAffected };
    },
    wall,
  };
}

/** Runs `work` as the request's login over `x`. */
export async function inWebsite<T>(env: ScreenEnv, x: Execute, work: () => Promise<T>): Promise<T> {
  const { user, tenant } = await session(env);
  return store.run({ here: databaseOver(env, x), user, tenant }, work);
}
