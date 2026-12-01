/** Super Admin screens without internet. Screens that ask MAVIN.pk (payments,
 * queries, reviews, sub supers, offline devices ...) get their last answer,
 * saved on this computer, when MAVIN.pk cannot be reached. Their first requests
 * are also asked every few hours, so a screen never opened is there too.
 * Only requests that read are ever saved or answered from here: a change made
 * without internet fails, as before. Answers are kept encrypted. */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** For each address, the actions that only read. */
export const ADMIN_READS: Record<string, string[]> = {
  "/api/queries/": ["unread", "list"],
  "/api/billing/": ["overview", "settings", "tenants", "invoices", "invoice", "bulkPreview", "reports"],
  "/api/payments/": ["overview", "requests", "merchants", "transactions"],
  "/api/sub-supers/owner/": ["listDistributors", "getDistributor", "pending", "getRequest", "report"],
  "/api/offline-licenses/": ["list", "history"],
  "/api/catalog/prices/": ["reviews", "unpriced"],
  "/api/catalog/duplicates/": ["pairs", "plan", "strength-plan", "log", "usage"],
  "/api/pra/": ["setup", "accounts", "rules", "templates", "cases"],
  "/api/fbr/": ["overview"],
  "/api/mail/admin/": ["mailboxes", "list", "get"],
  "/api/seo/admin/": ["overview", "dashboard", "jobs", "runs", "activity", "settings", "list"],
  "/api/eprocurement/admin/": ["counts", "vendors", "vendor", "categories", "organizations"],
};

/** What each screen asks first, as it asks it. (Duplicate Products is left to
 * when it is opened: its lists read the whole catalogue.) */
export function adminPrefetch(year: number): [string, Record<string, unknown>][] {
  const out: [string, Record<string, unknown>][] = [];
  const add = (path: string, ...bodies: Record<string, unknown>[]) => { for (const b of bodies) out.push([path, b]); };
  add("/api/queries/", { action: "unread" }, { action: "list", filter: "all", q: "" });
  add("/api/billing/", { action: "overview" }, { action: "settings" }, { action: "tenants" }, { action: "invoices", status: "all", q: "" });
  add("/api/payments/", { action: "overview" }, { action: "requests" }, { action: "merchants", tenantId: null }, { action: "transactions", tenantId: null });
  add("/api/sub-supers/owner/", { action: "listDistributors" }, { action: "pending" }, { action: "report", year, appId: null, subSuperId: null, rankBy: "amount" });
  add("/api/offline-licenses/", { action: "list" });
  add("/api/catalog/prices/", { action: "reviews", status: "pending" }, { action: "reviews", status: "decided" }, { action: "unpriced" });
  add("/api/pra/", { action: "accounts", search: "" }, { action: "rules", search: "", sector: "", status: "" }, { action: "templates" }, { action: "cases" });
  add("/api/fbr/", { action: "overview" });
  add("/api/mail/admin/", { action: "mailboxes" });
  add("/api/seo/admin/", { action: "overview" }, { action: "dashboard" }, { action: "jobs" }, { action: "runs", limit: 30 }, { action: "settings" }, { action: "list", table: "findings" }, { action: "list", table: "recommendations" });
  add("/api/eprocurement/admin/", { action: "counts" }, { action: "categories" }, { action: "organizations" },
    { action: "vendors", status: "pending", q: "" }, { action: "vendors", status: "approved", q: "" }, { action: "vendors", status: "blacklisted", q: "" });
  return out;
}

const pathOf = (path: string) => path.split("?")[0].replace(/\/?$/, "/");
/** The same request however its fields are ordered; an empty field equals a missing one. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

/** The name an answer is saved under, or null for a request that is not a read of a Super Admin screen. */
export function adminReadKey(path: string, body: string | undefined): string | null {
  const p = pathOf(path);
  const actions = ADMIN_READS[p];
  if (!actions || !body) return null;
  let b: Record<string, unknown>;
  try { b = JSON.parse(body) as Record<string, unknown>; } catch { return null; }
  if (!b || typeof b.action !== "string" || !actions.includes(b.action)) return null;
  return createHash("sha256").update(p + stable(b)).digest("hex").slice(0, 40);
}

export interface Crypt { encrypt(text: string): Buffer; decrypt(data: Buffer): string }
/** Answers kept, and the largest one. */
export const CACHE_ENTRIES = 300;
export const CACHE_MAX_BYTES = 6 * 1024 * 1024;

/** One signed-in owner's saved answers. */
export class AdminCache {
  private dir: string;
  private crypt: Crypt;
  constructor(dir: string, crypt: Crypt) { this.dir = dir; this.crypt = crypt; }
  private file(key: string) { return join(this.dir, `${key}.bin`); }

  save(key: string, body: string, at = new Date().toISOString()) {
    if (body.length > CACHE_MAX_BYTES) return;
    mkdirSync(this.dir, { recursive: true });
    writeFileSync(this.file(key), this.crypt.encrypt(JSON.stringify({ at, body })));
    this.prune();
  }

  load(key: string): { at: string; body: string } | null {
    if (!existsSync(this.file(key))) return null;
    try { return JSON.parse(this.crypt.decrypt(readFileSync(this.file(key)))) as { at: string; body: string }; } catch { return null; }
  }

  private prune() {
    const files = readdirSync(this.dir).filter((f) => f.endsWith(".bin"));
    if (files.length <= CACHE_ENTRIES) return;
    const old = files.map((f) => [f, statSync(join(this.dir, f)).mtimeMs] as const).sort((a, b) => a[1] - b[1]).slice(0, files.length - CACHE_ENTRIES);
    for (const [f] of old) try { unlinkSync(join(this.dir, f)); } catch { /* gone */ }
  }
}
