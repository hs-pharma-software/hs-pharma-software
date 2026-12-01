/** Super Admin billing in MAVIN for Windows. With internet MAVIN.pk answers.
 * Without it this computer's own copy answers, and what is done there is kept
 * and applied on MAVIN.pk when the internet returns. The rules are the
 * server's own (src/server/platformBilling.ts), so both work the same way.
 *
 * Every change carries the id of what it creates, so sending it again after a
 * lost answer changes nothing more. Invoices made without internet print with
 * their own numbers (…OFFxx-001) and keep them. */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as billing from "../../../src/server/platformBilling";
import { HttpError } from "../../../src/server/httpError";

/** One question to MAVIN.pk's /api/billing; status 0 when it cannot be reached. */
export type Send = (body: Record<string, unknown>) => Promise<{ status: number; body: string }>;
export interface Answer { status: number; body: string }
export interface BillingStatus { waiting: number; problems: { id: string; what: string; error: string }[]; copyAt: string | null }

const WRITES = new Set(["saveSettings", "create", "bulkCreate", "pay", "reversePayment", "cancel", "reminder"]);
const READS = new Set(["overview", "settings", "tenants", "invoices", "invoice", "bulkPreview", "reports"]);
export const isBillingWrite = (action: unknown) => typeof action === "string" && WRITES.has(action);
/** The copy is fetched again when it is older than this, after changes, and with "Sync now". */
export const BILLING_COPY_MS = 30 * 60_000;

/** The tables of the copy: the server's own (schema v116, and the columns of
 * tenants, packages and logins the rules read), plus the changes waiting. */
export const LOCAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, name TEXT, owner_name TEXT, phone TEXT, email TEXT, address TEXT, business_type TEXT, subscription_plan_id TEXT,
  subscription_status TEXT, subscription_started_at TEXT, subscription_expires_at TEXT, is_active INTEGER, created_at TEXT, updated_at TEXT, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS subscription_plans (id TEXT PRIMARY KEY, name TEXT, price REAL, duration_days INTEGER, annual_enabled INTEGER, annual_discount_pct REAL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, is_active INTEGER, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS platform_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS platform_invoices (id TEXT PRIMARY KEY, invoice_no INTEGER NOT NULL, number TEXT NOT NULL, tenant_id TEXT NOT NULL,
  tenant_name TEXT NOT NULL, tenant_owner TEXT, tenant_phone TEXT, tenant_email TEXT, tenant_address TEXT, issue_date TEXT NOT NULL, due_date TEXT NOT NULL,
  plan_id TEXT, plan_name TEXT, renew_days INTEGER NOT NULL DEFAULT 0, lines TEXT NOT NULL, subtotal REAL NOT NULL, discount REAL NOT NULL DEFAULT 0,
  tax_pct REAL NOT NULL DEFAULT 0, tax REAL NOT NULL DEFAULT 0, total REAL NOT NULL, paid REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
  notes TEXT, renewed_from TEXT, renewed_to TEXT, paid_at TEXT, cancelled_at TEXT, cancel_reason TEXT, created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS ux_platform_invoices_no ON platform_invoices (invoice_no);
CREATE TABLE IF NOT EXISTS platform_payments (id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, tenant_id TEXT NOT NULL, amount REAL NOT NULL, method TEXT NOT NULL,
  reference TEXT, paid_on TEXT NOT NULL, note TEXT, created_by TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS platform_reminders (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, invoice_id TEXT, kind TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS billing_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, op_id TEXT NOT NULL UNIQUE, what TEXT NOT NULL, op TEXT NOT NULL, error TEXT);
CREATE TABLE IF NOT EXISTS billing_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const ok = (result: unknown): Answer => ({ status: 200, body: JSON.stringify({ result }) });
const fail = (status: number, error: string): Answer => ({ status, body: JSON.stringify({ error }) });
const NO_COPY = "No internet, and this computer has no billing copy yet. Connect once and open this screen.";

export class AdminBilling {
  private db: DatabaseSync;
  private caller: billing.Caller;
  private send: Send;
  private now: () => Date;
  /** One change or send at a time, in order. */
  private turn: Promise<unknown> = Promise.resolve();
  private refreshing: Promise<void> | null = null;
  /** Something changed since the copy was fetched. */
  private stale = false;
  /** A change is being made: the copy is not replaced under it. */
  private writing = false;

  constructor(file: string, userId: string, send: Send, now: () => Date = () => new Date()) {
    mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;");
    this.db.exec(LOCAL_SCHEMA);
    this.caller = { userId, role: "super_admin" };
    this.send = send;
    this.now = now;
  }

  close() { try { this.db.close(); } catch { /* closed */ } }

  private sql: billing.Sql = {
    execute: async (q, args = []) => {
      const st = this.db.prepare(q);
      const values = args.map((v) => (v === undefined ? null : v)) as never[];
      if (st.columns().length) return { rows: st.all(...values) as Record<string, unknown>[], rowsAffected: 0 };
      return { rows: [], rowsAffected: Number(st.run(...values).changes) };
    },
    batch: async (list) => this.tx(() => list.map((s) => Number(this.db.prepare(s.sql).run(...((s.args ?? []).map((v) => (v === undefined ? null : v)) as never[])).changes))),
  };

  private tx<T>(run: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const r = run(); this.db.exec("COMMIT"); return r; } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  private meta(key: string): string | null {
    return (this.db.prepare(`SELECT value FROM billing_meta WHERE key = ?`).get(key) as { value?: string } | undefined)?.value ?? null;
  }
  private setMeta(key: string, value: string) { this.db.prepare(`INSERT OR REPLACE INTO billing_meta (key, value) VALUES (?, ?)`).run(key, value); }

  private waiting(): number { return Number((this.db.prepare(`SELECT COUNT(*) AS n FROM billing_outbox WHERE error IS NULL`).get() as { n: number }).n); }

  status(): BillingStatus {
    const problems = this.db.prepare(`SELECT op_id AS id, what, error FROM billing_outbox WHERE error IS NOT NULL ORDER BY seq`).all() as unknown as BillingStatus["problems"];
    return { waiting: this.waiting(), problems: problems.map((p) => ({ ...p })), copyAt: this.meta("copy_at") };
  }
  /** The Super Admin has read why changes were refused. */
  dismissProblems() { this.db.prepare(`DELETE FROM billing_outbox WHERE error IS NOT NULL`).run(); }

  private next<T>(run: () => Promise<T>): Promise<T> {
    const result = this.turn.then(run);
    this.turn = result.then(() => undefined, () => undefined);
    return result;
  }

  /** The page's request to /api/billing/. */
  handle(raw: string | undefined): Promise<Answer> {
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw ?? "") as Record<string, unknown>; } catch { return Promise.resolve(fail(400, "Unknown action.")); }
    const action = String(body?.action ?? "");
    if (WRITES.has(action)) {
      return this.next(async () => {
        this.writing = true;
        try { return await this.write(action, body); } finally { this.writing = false; if (this.stale) void this.refresh(); }
      });
    }
    if (READS.has(action)) return this.next(() => this.read(action, body));
    return Promise.resolve(fail(400, "Unknown action."));
  }

  /** Sends what is waiting; brings the copy up to date when it is old or
   * something changed (`now`: in any case, for "Sync now"). */
  sync(now = false): Promise<void> {
    return this.next(async () => { if (await this.flush() && (now || this.stale || this.old())) await this.refresh(); });
  }

  // ── Reading ─────────────────────────────────────────────────────────────

  private async read(action: string, body: Record<string, unknown>): Promise<Answer> {
    // What was done here must be on MAVIN.pk before its figures are shown.
    const sent = await this.flush();
    if (sent) {
      const res = await this.send(body);
      if (res.status === 200 && (this.stale || this.old())) void this.refresh();
      if (res.status !== 0) return res;
    }
    if (!this.meta("copy_at")) return fail(503, NO_COPY);
    try { return ok(await this.localRead(action, body)); } catch (e) { return this.refused(e); }
  }

  private localRead(action: string, b: Record<string, unknown>): Promise<unknown> {
    const { sql, caller } = this, now = this.now();
    switch (action) {
      case "overview": return billing.overview(sql, caller, now);
      case "settings": return billing.getSettings(sql, caller);
      case "tenants": return billing.listTenants(sql, caller, now);
      case "invoices": return billing.listInvoices(sql, caller, b, now);
      case "invoice": return billing.getInvoice(sql, caller, b.id);
      case "bulkPreview": return billing.bulkPreview(sql, caller, b, now);
      default: return billing.reports(sql, caller, b, now);
    }
  }

  private refused(e: unknown): Answer {
    if (e instanceof HttpError) return fail(e.status, e.message);
    return fail(500, e instanceof Error ? e.message : String(e));
  }

  // ── Changing ────────────────────────────────────────────────────────────

  private async write(action: string, body: Record<string, unknown>): Promise<Answer> {
    // Anything older goes first, so changes arrive in the order they were made.
    let online = await this.flush();
    const at = this.now().toISOString();
    const op = (a: billing.BillingOp["action"], input: Record<string, unknown>, id: string = randomUUID()): billing.BillingOp => ({ opId: randomUUID(), at, action: a, input, id });
    const input = { ...body };
    delete input.action;
    let ops: billing.BillingOp[];
    let chosen = 0;
    try {
      if (action === "bulkCreate") {
        // The list is worked out again, then one invoice per tenant still on it.
        const ids = Array.isArray(body.tenantIds) ? body.tenantIds.filter((x): x is string => typeof x === "string") : [];
        if (!ids.length || ids.length > billing.MAX_OPS) return fail(400, "Choose 1 to 100 tenants at a time.");
        chosen = ids.length;
        let preview: { ready: { tenantId: string }[] } | null = null;
        if (online) {
          const res = await this.send({ action: "bulkPreview", withinDays: body.withinDays });
          if (res.status === 0) online = false;
          else if (res.status !== 200) return res;
          else preview = (JSON.parse(res.body) as { result: { ready: { tenantId: string }[] } }).result;
        }
        if (!preview) {
          if (!this.meta("copy_at")) return fail(503, NO_COPY);
          preview = await billing.bulkPreview(this.sql, this.caller, body, this.now());
        }
        const ready = new Set(preview.ready.map((r) => r.tenantId));
        ops = ids.filter((id) => ready.has(id)).map((tenantId) => op("create", { tenantId, term: "plan" }));
        if (!ops.length) return ok({ created: 0, skipped: chosen });
      } else if (action === "reversePayment") {
        // The payment meant: the latest one as MAVIN.pk (or this copy) has it now.
        let payments: { id: string }[] | null = null;
        if (online) {
          const res = await this.send({ action: "invoice", id: body.id });
          if (res.status === 0) online = false;
          else if (res.status !== 200) return res;
          else payments = (JSON.parse(res.body) as { result: { payments: { id: string }[] } }).result.payments;
        }
        if (!payments) {
          if (!this.meta("copy_at")) return fail(503, NO_COPY);
          payments = (await billing.getInvoice(this.sql, this.caller, body.id)).payments;
        }
        const last = payments.at(-1);
        if (!last) return fail(409, "This invoice has no payment.");
        ops = [op("reversePayment", input, last.id)];
      } else {
        ops = [op(action as billing.BillingOp["action"], action === "saveSettings" ? { settings: body.settings } : input)];
      }

      if (online) {
        const res = await this.send({ action: "sync", ops });
        if (res.status === 200) {
          this.stale = true;
          return this.answer(action, (JSON.parse(res.body) as { result: billing.OpResult[] }).result, chosen);
        }
        if (res.status !== 0) return res;
      }
      return await this.keep(action, ops, chosen);
    } catch (e) {
      return this.refused(e);
    }
  }

  /** The screen's answer, shaped as MAVIN.pk answers the action itself. */
  private answer(action: string, results: billing.OpResult[], chosen: number): Answer {
    const made = results.filter((r) => r.ok);
    if (action === "bulkCreate" && made.length) return ok({ created: made.length, skipped: chosen - made.length });
    const first = results[0];
    return first.ok ? ok(first.result) : fail(first.status, first.error);
  }

  /** Without internet: done on this computer's copy and kept to be sent. */
  private async keep(action: string, ops: billing.BillingOp[], chosen: number): Promise<Answer> {
    if (!this.meta("copy_at")) return fail(503, NO_COPY);
    const results: billing.OpResult[] = [];
    for (const o of ops) {
      if (o.action === "create") o.number = await this.offlineNumber();
      const [r] = await billing.applyOps(this.sql, this.caller, [o], this.now());
      results.push(r);
      // Refused here: nothing happened, so nothing to send.
      if (r.ok) this.db.prepare(`INSERT INTO billing_outbox (op_id, what, op) VALUES (?, ?, ?)`).run(o.opId, describe(o, r.result), JSON.stringify(o));
    }
    this.stale = true;
    return this.answer(action, results, chosen);
  }

  private async offlineNumber(): Promise<string> {
    let code = this.meta("number_code");
    if (!code) { code = randomBytes(1).toString("hex").toUpperCase(); this.setMeta("number_code", code); }
    const seq = Number(this.meta("number_seq") ?? 0) + 1;
    this.setMeta("number_seq", String(seq));
    const { invoice } = await billing.getSettings(this.sql, this.caller);
    return `${invoice.prefix}OFF${code}-${String(seq).padStart(3, "0")}`;
  }

  // ── With MAVIN.pk ───────────────────────────────────────────────────────

  /** Sends the waiting changes. True when none is left waiting. */
  private async flush(): Promise<boolean> {
    for (let round = 0; round < 100; round++) {
      const rows = this.db.prepare(`SELECT op_id, op FROM billing_outbox WHERE error IS NULL ORDER BY seq LIMIT ?`).all(billing.MAX_OPS) as { op_id: string; op: string }[];
      if (!rows.length) return true;
      const res = await this.send({ action: "sync", ops: rows.map((r) => JSON.parse(r.op) as billing.BillingOp) });
      if (res.status !== 200) return false;
      const results = (JSON.parse(res.body) as { result: billing.OpResult[] }).result;
      this.tx(() => {
        for (const r of results) {
          if (r.ok) this.db.prepare(`DELETE FROM billing_outbox WHERE op_id = ?`).run(r.opId);
          // Refused (say, paid on the website meanwhile): kept to be shown, not sent again.
          else this.db.prepare(`UPDATE billing_outbox SET error = ? WHERE op_id = ?`).run(r.error.slice(0, 300), r.opId);
        }
      });
      this.stale = true;
      if (!results.length) return false;
    }
    return false;
  }

  private old() { const at = this.meta("copy_at"); return !at || this.now().getTime() - Date.parse(at) >= BILLING_COPY_MS; }

  /** Replaces the copy with MAVIN.pk's, when nothing is waiting to be sent. */
  refresh(): Promise<void> {
    if (!this.refreshing) {
      this.refreshing = (async () => {
        if (this.waiting()) return;
        const res = await this.send({ action: "snapshot" });
        // A change made while the answer was on its way stays: fetched again later.
        if (res.status !== 200 || this.writing || this.waiting()) return;
        this.load((JSON.parse(res.body) as { result: billing.Snapshot }).result);
        this.stale = false;
      })().catch(() => undefined).finally(() => { this.refreshing = null; });
    }
    return this.refreshing;
  }

  private load(s: billing.Snapshot) {
    this.tx(() => {
      const put = (table: string, rows: Record<string, unknown>[]) => {
        this.db.exec(`DELETE FROM ${table}`);
        const have = new Set((this.db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((c) => c.name));
        for (const row of rows) {
          const cols = Object.keys(row).filter((c) => have.has(c));
          this.db.prepare(`INSERT OR REPLACE INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...(cols.map((c) => row[c] ?? null) as never[]));
        }
      };
      put("tenants", s.tenants);
      put("subscription_plans", s.plans);
      put("users", Array.from({ length: s.accounts.total }, (_, i) => ({ id: i + 1, is_active: i < s.accounts.active ? 1 : 0 })));
      put("platform_settings", [{ key: "billing", value: JSON.stringify(s.settings), updated_at: s.at }]);
      put("platform_invoices", s.invoices);
      put("platform_payments", s.payments);
      put("platform_reminders", s.reminders);
      this.setMeta("copy_at", s.at);
    });
  }
}

/** A change in words, for the list of those MAVIN.pk refused. */
function describe(o: billing.BillingOp, result: unknown): string {
  const r = (result ?? {}) as { number?: string; tenantName?: string; invoice?: { number?: string } };
  const number = r.number ?? r.invoice?.number ?? "";
  switch (o.action) {
    case "create": return `New invoice ${o.number ?? number} for ${r.tenantName ?? "a tenant"}`;
    case "pay": return `Payment of Rs ${Number(o.input.amount)} on ${number}`;
    case "reversePayment": return `Removing a payment of ${number}`;
    case "cancel": return `Cancelling ${number}`;
    case "saveSettings": return "Billing settings";
    default: return "A WhatsApp reminder note";
  }
}
