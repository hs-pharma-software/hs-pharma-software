/** MAVIN desktop: Electron main process.
 *
 * The window shows the MAVIN web app itself (bundled, served from
 * mavin://app/), so screens, menus and shortcuts are the same as on the web.
 * - Online: the page's server calls go through here to MAVIN.pk; the session
 *   cookie stays here (Windows-protected), never in the page.
 * - Offline: the page reads a read-only copy of this business's data (same
 *   structure as the server's database) and saves cash sales through the
 *   offline engine (core/device.ts): one local transaction each, sent to the
 *   server exactly once when the connection returns.
 * The window is locked down: context isolation, no Node in the page, sandbox,
 * no navigation away from the app, a fixed list of validated calls. */
import { app, BrowserWindow, dialog, ipcMain, net, powerMonitor, protocol, safeStorage, shell } from "electron";
import { autoUpdater } from "electron-updater";

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, normalize } from "node:path";
import { pathToFileURL } from "node:url";
import { OfflineDevice, TransportError, type OriginalInvoice, type SaleInput, type SecretStore, type Transport } from "./core/device";
import { Mirror, readOnlySql } from "./core/mirror";
import { answerableLocally, catalogueOnly, copiedTables, copyReady, fillCopy, followCopy, restartCopy } from "./core/replicaSync";
import { dataLocation } from "./core/dataLocation";
import { AFTER_SAVE_MS, CATCH_UP_WAIT_MS, REFRESH_AFTER_AWAY_MS, SALES_COPY_TABLES, answerFromCopy, SALES_SYNC_RETRY_MS, catalogueDue, copyBehind, copyFresh, dueWhileInUse, salesSyncDue, pageMayCall, salesCopyNewer, syncInterval, syncNeeded, writesCatalogue, entryFromCopy } from "./core/syncPolicy";
import { AdminCache, adminPrefetch, adminReadKey } from "./core/adminCache";
import { AdminBilling, isBillingWrite } from "./core/adminBilling";
import { checkPin, clearPin, cookieHeader, hasPin, jarKey, migrateLegacyPin, readJar, savedAccounts, sessionKey, setPin, takeSetCookies, writeJar, type Secrets } from "./core/accounts";
import { callAllowed, PROTOCOL_VERSION, type CallModule } from "../../src/offline/protocol";

const API_BASE = (process.env.MAVIN_API_BASE || "https://app.mavin.pk").replace(/\/+$/, "");
// MAVIN.pk is billed for every call: nothing is asked unless there is a reason (core/syncPolicy.ts).
/** How often this computer looks (locally) for something waiting to be sent. */
const SYNC_CHECK_EVERY_MS = 60_000;
/** The connection is watched this often: Windows' own network state, and, only while offline, MAVIN.pk. */
const PROBE_EVERY_MS = 15_000;
const MIRROR_EVERY_MS = 15 * 60_000;
/** Incremental after the initial copy; full refresh once daily. */
const MIRROR_TABLES = ["tenants", "branches", "settings", "users", "categories", "sub_categories", "uoms", "products", "price_list", "product_batches", "customers", "salesmen", "suppliers"];
/** Recent history of this branch (the server's window), only what changed. Documents before their items. */
const HISTORY_TABLES = ["invoices", "invoice_items", "purchases", "purchase_items", "expenses", "cash_register_entries", "ledger_adjustments"];
const APP_ORIGIN = "mavin://app";
/** The login last signed in on this computer: signed in again when the app opens (no password). */
const LAST_USER_KEY = "last-user";

protocol.registerSchemesAsPrivileged([{ scheme: "mavin", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

/** Development only (never in the installed app): a separate data folder for
 * test runs (set before the instance lock, which belongs to the folder). */
if (!app.isPackaged && process.env.MAVIN_DATA_DIR) app.setPath("userData", process.env.MAVIN_DATA_DIR);
/** The app's own folder (Windows-encrypted secrets, browser data). */
const appData = app.getPath("userData");

/** One process per Windows user: one writer of the database. A second copy
 * hands over to the first (which shows its window) and exits at once. */
const primary = app.requestSingleInstanceLock();
if (!primary) app.exit(0);
/** Databases and backups: a hidden folder on a drive other than C: when there is one (core/dataLocation.ts). */
const dataRoot = primary && app.isPackaged ? chooseDataRoot() : appData;
function chooseDataRoot(): string {
  try {
    return dataLocation(appData, process.env.USERNAME || "user");
  } catch (e) {
    // Never start empty beside the real data: say what is wrong and close.
    dialog.showErrorBox("MAVIN Offline cannot open its data", e instanceof Error ? e.message : String(e));
    app.exit(1);
    return appData;
  }
}
const resources = app.isPackaged ? process.resourcesPath : join(__dirname, "..", "resources");
const webRoot = app.isPackaged ? join(process.resourcesPath, "web") : join(__dirname, "..", "..", "out");
/** Development only (never in the installed app): a test server's public key. */
const publicKeyFile = !app.isPackaged && process.env.MAVIN_PUBLIC_KEY_FILE ? process.env.MAVIN_PUBLIC_KEY_FILE : join(resources, "offline-public.pem");

/** Secrets encrypted by Windows for this user account (safeStorage = DPAPI). */
const secrets: SecretStore & Secrets = {
  list(prefix) {
    try { return readdirSync(join(appData, "secrets")).filter((f) => f.startsWith(prefix) && f.endsWith(".bin")).map((f) => f.slice(0, -4)); } catch { return []; }
  },
  get(name) {
    const f = join(appData, "secrets", `${name}.bin`);
    if (!existsSync(f) || !safeStorage.isEncryptionAvailable()) return null;
    try { return safeStorage.decryptString(readFileSync(f)); } catch { return null; }
  },
  set(name, value) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure storage is not available for this account.");
    mkdirSync(join(appData, "secrets"), { recursive: true });
    writeFileSync(join(appData, "secrets", `${name}.bin`), safeStorage.encryptString(value));
  },
  del(name) { try { writeFileSync(join(appData, "secrets", `${name}.bin`), Buffer.alloc(0)); } catch { /* none */ } },
};

// ── Connection state ──────────────────────────────────────────────────────

let online: boolean | null = null;
function setOnline(v: boolean) {
  if (online === v) return;
  const was = online;
  online = v;
  pushStatus();
  // Back online: send what was saved here, then refresh the copy (never reloads the page).
  if (v && was === false) { void syncAll(true); void refreshReplica(); syncBilling(signedInOwner()); }
}

/** A kept-alive connection the server had already closed: the request never
 * arrived, so it can be sent again at once. */
const droppedConnection = (e: unknown) => /ECONNRESET|EPIPE|UND_ERR_SOCKET|other side closed|socket hang up/i.test(`${e instanceof Error ? e.message : ""} ${String((e as { cause?: { code?: string; message?: string } })?.cause?.code ?? "")} ${String((e as { cause?: { message?: string } })?.cause?.message ?? "")}`);

/** Device calls (offline engine) to the server. One immediate retry on a
 * dropped connection: every engine call is safe to repeat (the server answers
 * a repeated push with its stored result) except setting up a device, which
 * is never repeated. */
const transport: Transport = {
  async post<T>(path: string, body: unknown, headers: Record<string, string>): Promise<T> {
    const action = (body as { action?: string })?.action;
    let res: Response | null = null;
    for (let attempt = 0; !res; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 30_000);
      try {
        res = await fetch(`${API_BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
      } catch (e) {
        if (attempt === 0 && action !== "provision" && droppedConnection(e)) continue;
        console.error("[transport]", path, action, e instanceof Error ? `${e.message} ${String((e as { cause?: unknown }).cause ?? "")}` : e);
        setOnline(false);
        throw new TransportError("No connection", null);
      } finally {
        clearTimeout(timer);
      }
    }
    setOnline(true);
    const data = (await res.json().catch((e) => { console.error("[transport] unreadable answer", path, res.status, e instanceof Error ? e.message : e); return null; })) as (T & { error?: string }) | null;
    if (!res.ok) throw new TransportError(data?.error ?? `MAVIN.pk answered ${res.status}`, res.status);
    if (data === null) throw new TransportError("No connection", null);
    return data;
  },
};

// ── The page's own server calls (the web app's /api/...), with the session cookie kept here ──

/** The session cookies of the login in use. Each login's own cookies are also kept on disk (core/accounts.ts),
 * so its copy can be kept up to date while another login is the one in use. */
const cookies = new Map<string, string>();
/** Whose cookies `cookies` are (null while another login is signing in). */
let activeUserId: string | null = null;
/** The sign-in kept from the last run. Only once the app is ready: before that Windows
 * encryption does not work and the saved sign-in reads as none (every screen then
 * opened empty after a restart, "Your session has ended"). */
function loadCookies() {
  try {
    migrateLegacyPin(secrets);
    const last = secrets.get(LAST_USER_KEY);
    let jar = last ? readJar(secrets, last) : new Map<string, string>();
    // Earlier versions kept one set of cookies, for the login last signed in.
    if (!jar.size) { try { jar = new Map(Object.entries(JSON.parse(secrets.get("web-cookies") || "{}") as Record<string, string>)); } catch { /* unreadable */ } }
    for (const [k, v] of jar) cookies.set(k, v);
    activeUserId = last ?? null;
    if (last && jar.size) writeJar(secrets, last, cookies);
  } catch { /* unreadable: the next sign-in saves it again */ }
}

const lastUser = () => secrets.get(LAST_USER_KEY);
/** The login that opens next has a PIN (or none is open and some login has one): the PIN screen comes first. */
function lockNeeded(): boolean {
  const last = lastUser();
  return last ? hasPin(secrets, last) : savedAccounts(secrets).some((a) => a.hasPin);
}

function keepCookies(res: Response, jar: Map<string, string> = cookies, owner: string | null = activeUserId) {
  const list = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  if (!list.length || !takeSetCookies(jar, list)) return;
  if (owner) { try { writeJar(secrets, owner, jar); } catch { /* storage unavailable: kept for this run */ } }
}

async function pageRequest(a: unknown) {
  const path = typeof (a as { path?: unknown })?.path === "string" ? (a as { path: string }).path : "";
  // Switching with a password: the login in use stays saved; only the new one signs in.
  if (passwordLoginRequired && path.startsWith("/api/auth/logout")) return { status: 200, body: "{}" };
  if (!path.startsWith("/api/auth/login")) return pageRequestInner(a);
  // A sign-in sets the new login's cookies: they are not written under the one in use.
  const before = activeUserId;
  activeUserId = null;
  const res = await pageRequestInner(a);
  if (res.status !== 200) activeUserId = before;
  return res;
}

async function pageRequestInner(a: unknown) {
  const o = a as { path?: unknown; method?: unknown; body?: unknown; headers?: unknown };
  const path = typeof o?.path === "string" ? o.path : "";
  if (!pageMayCall(path)) throw new Error("Not allowed.");
  const method = o.method === "GET" ? "GET" : "POST";
  const headers: Record<string, string> = {};
  const h = (o.headers ?? {}) as Record<string, unknown>;
  for (const k of ["Content-Type", "X-Branch"]) if (typeof h[k] === "string") headers[k] = h[k] as string;
  if (path.startsWith("/api/db")) pageBranch = headers["X-Branch"] ?? "";
  Object.assign(headers, pageHeaders(headers));
  const body = method === "GET" ? undefined : typeof o.body === "string" ? o.body : undefined;
  // The Super Admin's billing: MAVIN.pk, or this computer's own copy without internet.
  const billingOwner = method === "POST" && /^\/api\/billing\/?$/.test(path) ? signedInOwner() : null;
  if (billingOwner) return billingRequest(billingOwner, body);
  // A save (anything but a read): screens read MAVIN.pk until the copy has it, which is fetched at once.
  const saving = method !== "GET" && !path.startsWith("/api/replica") && !path.startsWith("/api/auth/me") && !safeToRepeat(method, path, body);
  if (!saving) {
    const key = method === "POST" ? adminReadKey(path, body) : null;
    const owner = key ? signedInOwner() : null;
    const res = await sendPage(path, method, headers, body, false);
    if (!key || !owner) return res;
    if (res.status === 200) { try { adminCache(owner).save(key, res.body); } catch (e) { logCopy(`admin answer not saved: ${errorText(e)}`); } return res; }
    // No connection: the last answer to the same question.
    const kept = res.status === 0 ? adminCache(owner).load(key) : null;
    return kept ? { status: 200, body: kept.body } : res;
  }
  markSaved();
  const sent = sendPage(path, method, headers, body, true);
  const settled = sent.then(() => undefined, () => undefined);
  savesOnTheWay.add(settled);
  void settled.then(() => savesOnTheWay.delete(settled));
  return sent;
}

let billingBook: { userId: string; book: AdminBilling } | null = null;
/** The signed-in owner's billing copy, with the changes waiting to be sent. */
function adminBilling(userId: string): AdminBilling {
  if (billingBook?.userId !== userId) {
    billingBook?.book.close();
    billingBook = {
      userId,
      book: new AdminBilling(join(appData, "billing", `${safeName(userId)}.db`), userId, async (message) => {
        // Only with that owner's own sign-in.
        if (signedInOwner() !== userId) return { status: 0, body: "" };
        return sendPage("/api/billing/", "POST", pageHeaders({ "Content-Type": "application/json" }), JSON.stringify(message), false);
      }),
    };
  }
  return billingBook.book;
}
/** Sends the owner's waiting billing changes and keeps the copy current. */
function syncBilling(userId: string | null, now = false) {
  if (!userId || quitting) return;
  void adminBilling(userId).sync(now).catch((e) => logCopy(`billing copy: ${errorText(e)}`)).finally(pushStatus);
}
async function billingRequest(userId: string, body: string | undefined) {
  const res = await adminBilling(userId).handle(body);
  let action: unknown;
  try { action = (JSON.parse(body ?? "") as { action?: unknown }).action; } catch { /* refused above */ }
  // A renewal changes the tenant too: the catalogue copy follows.
  if (res.status === 200 && isBillingWrite(action) && online !== false) { markSaved(); setTimeout(() => void refreshReplica(), 200); }
  pushStatus();
  return res;
}

/** Saves from the page that MAVIN.pk has not answered yet: until it has, the copy cannot hold them. */
const savesOnTheWay = new Set<Promise<void>>();

async function sendPage(path: string, method: "GET" | "POST", headers: Record<string, string>, body: string | undefined, saving: boolean) {
  for (let attempt = 0; ; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30_000);
    try {
      const res = await fetch(`${API_BASE}${path}`, { method, headers, body, signal: ctrl.signal });
      keepCookies(res);
      setOnline(true);
      if (saving) { markSaved(); setTimeout(() => void refreshReplica(writesCatalogue(path, body)), 200); syncAfterSave(); }
      return { status: res.status, body: await res.text() };
    } catch (e) {
      // A kept-alive connection the server had closed: sent again once, only if repeating is harmless.
      if (attempt === 0 && droppedConnection(e) && safeToRepeat(method, path, body)) continue;
      console.error("[page]", method, path.split("?")[0], e instanceof Error ? `${e.message} ${String((e as { cause?: unknown }).cause ?? "")}` : e);
      setOnline(false);
      return { status: 0, body: "" };
    } finally {
      clearTimeout(timer);
    }
  }
}

/** The headers of the page's calls: this app, and its sign-in (kept here, never in the page). */
function pageHeaders(given: Record<string, string>): Record<string, string> {
  // The app's sign-in lasts between openings (MAVIN.pk renews it while in use).
  const headers: Record<string, string> = { ...given, "X-Mavin-Client": "desktop" };
  if (cookies.size) headers.Cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  return headers;
}

/** Repeating this page call cannot change anything twice: a GET, signing in,
 * or database statements that only read. Saves are never repeated. */
function safeToRepeat(method: string, path: string, body: string | undefined) {
  if (method === "GET" || path.startsWith("/api/auth/login")) return true;
  // Reading shared catalogue prices changes nothing of the business's own.
  if (path.startsWith("/api/catalog/prices") && /"action":"(defaults|notices)"/.test(body ?? "")) return true;
  // The Super Admin screens' lists.
  if (adminReadKey(path, body)) return true;
  if (!path.startsWith("/api/db") || !body) return false;
  try {
    const b = JSON.parse(body) as { statements?: { sql?: unknown }[] };
    return Array.isArray(b.statements) && b.statements.length > 0 && b.statements.every((s) => typeof s?.sql === "string" && readOnlySql(s.sql));
  } catch { return false; }
}

// ── Offline engine and the read-only copy ────────────────────────────────

let device: OfflineDevice;
let mirror: Mirror | null = null;
let win: BrowserWindow | null = null;
let quitting = false;
let passwordLoginRequired = false;
/** The saved PIN was entered in this run (or none is set). */
let pinUnlocked = false;

/** The offline engine signs the remembered login in again, so offline sales work without a password. */
function resumeDeviceUser() {
  const userId = secrets.get(LAST_USER_KEY);
  if (!userId || !device?.provisioned) return;
  try { device.resumeUser(userId); } catch (e) { console.error("[resume]", e instanceof Error ? e.message : e); }
}
let lastMirror = 0;
let lastHistory = 0;
let mirrorFailures = 0;
let mirrorRetryAt = 0;

function openMirror() {
  const id = device.identity;
  if (!id || mirror) return;
  const schemaFile = join(resources, "schema.sql");
  if (!existsSync(schemaFile)) return;
  mirror = new Mirror(join(dataRoot, "data", id.tenantId.replace(/[^\w-]/g, "_"), id.branchId.replace(/[^\w-]/g, "_"), "mirror.db"), readFileSync(schemaFile, "utf8"));
  overlay();
}

function overlay() {
  const id = device.identity;
  if (!id) return;
  // Never the platform owner's copy: this business's sales have no place in it.
  for (const m of [mirror, replica && !replica.admin ? replica.m : null]) {
    if (!m) continue;
    try { m.overlay(device.localSales(30), device.stockNow(), id.tenantId, id.branchId); } catch (e) { console.error("[copy] overlay", e); }
  }
}

// ── The local copy of the business (Phase 1: fast screens for every business) ──
//
// The platform owner (Super Admin) has one too, of the catalogue and the admin
// lists only. It answers screens like a business's, and offline.
//
// One copy per login and branch, filled on first use and then kept up to
// date from MAVIN.pk's change log every few seconds (core/replicaSync.ts).
// Screens read it while it is complete, belongs to the same login and branch
// as the page, and nothing saved from here is still on its way into it;
// otherwise they read MAVIN.pk as before. Saving always goes to MAVIN.pk.

let replicaFailures = 0;
let replicaRetryAt = 0;
let replica: { m: Mirror; userId: string; tenantId: string; branch: string; admin: boolean } | null = null;
/** "Sync now": the next run asks for the shared catalogue too, due or not. */
let wantCatalogue = false;
/** The branch the page last asked for (X-Branch); "" = the login's default. */
let pageBranch = "";
/** When something was last saved from this computer, and when the copy last caught up after starting at a time. */
let lastWriteAt = 0;
let caughtUpFrom = 0;
let replicaBusy: Promise<void> | null = null;
let replicaNote: string | null = null;
/** Why the last attempt to bring the copy up to date failed (cleared by a good one). */
let replicaError: string | null = null;

/** Something was saved from here: the copy is not read until it has it. The mark
 * is kept in the copy, so it holds after the app is closed and opened again. */
function markSaved() {
  lastWriteAt = Date.now();
  try { replica?.m.setMeta("saved_not_copied", "1"); } catch { /* copy closed */ }
}
const savedNotYetCopied = (m: Mirror) => (lastWriteAt > 0 && lastWriteAt >= caughtUpFrom) || m.meta("saved_not_copied") === "1";

async function asLogin<T>(path: string, body: unknown, extraHeaders: Record<string, string> = {}, branch: string = pageBranch, who: { jar: Map<string, string>; owner: string | null } = { jar: cookies, owner: activeUserId }): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...extraHeaders };
  if (branch) headers["X-Branch"] = branch;
  if (who.jar.size) headers.Cookie = cookieHeader(who.jar);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60_000);
  // A kept-alive connection the server had closed: asking again is harmless for the copy's questions.
  const repeatable = path.startsWith("/api/auth/me") || path.startsWith("/api/replica");
  const send = () => fetch(`${API_BASE}${path}`, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal });
  try {
    const res = await send().catch((e) => { if (repeatable && droppedConnection(e)) return send(); throw e; });
    keepCookies(res, who.jar, who.owner);
    const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok || data === null) throw new Error(data?.error ?? `MAVIN.pk answered ${res.status}`);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/** The copy for the signed-in login and the page's branch (opened, or switched). */
async function currentReplica() {
  if (!cookies.size) return null;
  const me = await asLogin<{ userId: string; role: string; tenantId: string | null; platformRole: string | null }>("/api/auth/me/", undefined);
  const admin = me.role === "super_admin" && !me.platformRole;
  if (!admin && (!me.tenantId || me.role === "super_admin" || me.platformRole)) return null;
  const tenantId = admin ? "" : me.tenantId!;
  const branch = admin ? "" : pageBranch;
  if (replica && replica.userId === me.userId && replica.tenantId === tenantId && replica.branch === branch) return replica;
  return openCopy(admin ? adminCopyFile(me.userId) : copyFile(tenantId, branch, me.userId), { userId: me.userId, tenantId, branch, admin });
}

/** Opens a login's copy in place of the one open. */
function openCopy(file: string, who: { userId: string; tenantId: string; branch: string; admin: boolean }) {
  const schemaFile = join(resources, "schema.sql");
  if (!existsSync(schemaFile)) return null;
  try { replica?.m.close(); } catch { /* closed */ }
  replica = { m: new Mirror(file, readFileSync(schemaFile, "utf8")), ...who };
  caughtUpFrom = 0;
  // Another copy: the last one's failure does not delay it.
  replicaFailures = 0;
  replicaRetryAt = 0;
  replicaError = null;
  return replica;
}

const safeName = (s: string) => s.replace(/[^\w-]/g, "_");
const copyFile = (tenantId: string, branch: string, userId: string) => join(dataRoot, "data", safeName(tenantId), safeName(branch || "default"), "users", safeName(userId), "copy.db");

const adminCopyFile = (userId: string) => join(dataRoot, "data", "_platform", "users", safeName(userId), "copy.db");

/** The platform owner last signed in here and still is (their PIN entered, if one is set), or null. */
function signedInOwner(): string | null {
  if (passwordLoginRequired || (lockNeeded() && !pinUnlocked)) return null;
  const userId = secrets.get(LAST_USER_KEY);
  const saved = userId ? secrets.get(sessionKey(userId)) : null;
  if (!userId || !saved) return null;
  try {
    const u = (JSON.parse(saved) as { session?: { user?: { role?: string; platformRole?: string | null } } }).session?.user;
    return u?.role === "super_admin" && !u.platformRole ? userId : null;
  } catch { return null; }
}

/** The platform owner's complete copy on this computer, or null. */
function ownerCopy(userId: string): Mirror | null {
  if (replica?.admin && replica.userId === userId) return copyReady(replica.m) ? replica.m : null;
  const file = adminCopyFile(userId);
  const r = existsSync(file) ? openCopy(file, { userId, tenantId: "", branch: "", admin: true }) : null;
  return r && copyReady(r.m) ? r.m : null;
}

/** Offline: the copy of the login signed in on the offline engine (opened
 * from disk when the app started without internet), if it is complete. */
function offlineCopy(): Mirror | null {
  const u = device.user;
  const ident = device.identity;
  if (!u || !ident) return null;
  if (replica && !replica.admin) return replica.userId === u.id && replica.tenantId === ident.tenantId && copyReady(replica.m) ? replica.m : null;
  const file = copyFile(ident.tenantId, "", u.id);
  const r = existsSync(file) ? openCopy(file, { userId: u.id, tenantId: ident.tenantId, branch: "", admin: false }) : null;
  return r && copyReady(r.m) ? r.m : null;
}

/** Fills the copy the first time, then brings it up to date (one run at a time). */
let replicaAgain = false;
function refreshReplica(force = false): Promise<void> {
  if (force) { replicaRetryAt = 0; wantCatalogue = true; }
  // Asked again while a run is on (a save just landed): one more run right after it.
  if (replicaBusy) { replicaAgain = true; return replicaBusy; }
  {
    replicaBusy = (async () => {
      if (quitting || online === false || accountLock || Date.now() < replicaRetryAt) return;
      const startedAt = Date.now();
      lastCopyRun = startedAt;
      const asked = wantCatalogue;
      wantCatalogue = false;
      let mine: typeof replica = null;
      try {
        const r = await currentReplica();
        if (!r) return;
        mine = r;
        const what = r.admin ? "the catalogue and admin lists" : "this business's data";
        const call = <T,>(body: Record<string, unknown>) => asLogin<{ result: T; userId?: string }>("/api/replica/", body, {}, r.branch).then((x) => {
          // Someone else signed in while this ran: their rows must not go into this login's copy.
          if (replica !== r || (x.userId && x.userId !== r.userId)) throw new Error("Another login was opened.");
          return x.result;
        });
        if (!copyReady(r.m)) replicaNote = `Copying ${what} to this computer…`;
        await fillCopy(r.m, call, (done, total, now) => { copyVersion++; replicaNote = `Copying ${what} to this computer: ${now.rows.toLocaleString("en-PK")} records, ${done} of ${total} lists…`; pushStatus(); });
        const changed = await followCopy(r.m, call, {
          shared: r.admin || asked || catalogueDue(r.m.meta("replica_shared_at"), startedAt),
          // A computer far behind says what it is doing.
          onProgress: (rows) => { replicaNote = `Updating this computer's copy: ${rows.toLocaleString("en-PK")} changes so far…`; pushStatus(); },
        });
        if (changed > 0) copyVersion++;
        if (changed > 1000) logCopy(`copy updated (${r.admin ? "Super Admin" : "business"}): ${changed} changes in ${Math.round((Date.now() - startedAt) / 1000)} s`);
        if (r.admin && (asked || catalogueDue(prefetchedAt ? new Date(prefetchedAt).toISOString() : null, Date.now()))) { prefetchedAt = Date.now(); void prefetchAdmin(r.userId); }
        if (r.admin && signedInOwner() === r.userId) syncBilling(r.userId, asked);
        overlay();
        replicaNote = null;
        replicaError = null;
        replicaFailures = 0;
        replicaRetryAt = 0;
        if (r === replica) {
          caughtUpFrom = startedAt;
          // Everything saved before this run started is in the copy now.
          if (lastWriteAt < startedAt) r.m.setMeta("saved_not_copied", "0");
        }
      } catch (e) {
        wantCatalogue ||= asked;
        // Another login took over: not a failure. Its own copy is brought up to date next.
        if (mine && (mine !== replica || errorText(e).startsWith("Another login was opened"))) {
          replicaNote = null;
          // The same copy still open: wait a minute rather than ask again at once.
          replicaRetryAt = mine === replica ? Date.now() + 60_000 : 0;
          return;
        }
        replicaRetryAt = Date.now() + Math.min(3_600_000, 60_000 * 2 ** Math.min(replicaFailures++, 6));
        console.error("[copy]", errorText(e));
        logCopy(`copy update failed: ${errorText(e)}`);
        replicaError = e instanceof Error ? e.message : String(e);
        replicaNote = null;
      }
      pushStatus();
    })().finally(() => {
      replicaBusy = null;
      if (replicaAgain) { replicaAgain = false; void refreshReplica(); }
    });
  }
  return replicaBusy;
}

/** A login is being switched: nothing is written to any copy meanwhile. */
let accountLock = false;
let othersCancel = false;
let othersBusy: Promise<void> | null = null;
const othersRetry = new Map<string, { failures: number; until: number }>();
const OTHERS_EVERY_MS = 30 * 60_000;

/** Another login's copy, brought up to date with its own session (not the one in use). A first copy is made the same way. */
async function refreshOther(userId: string) {
  const jar = readJar(secrets, userId);
  // Signed out of: nothing to ask with.
  if (!jar.size) return;
  const who = { jar, owner: userId };
  const me = await asLogin<{ userId: string; role: string; tenantId: string | null; platformRole: string | null }>("/api/auth/me/", undefined, {}, "", who);
  if (me.userId !== userId) return;
  const admin = me.role === "super_admin" && !me.platformRole;
  if (!admin && (!me.tenantId || me.role === "super_admin" || me.platformRole)) return;
  const schemaFile = join(resources, "schema.sql");
  if (!existsSync(schemaFile)) return;
  const m = new Mirror(admin ? adminCopyFile(userId) : copyFile(me.tenantId!, "", userId), readFileSync(schemaFile, "utf8"));
  try {
    const call = <T,>(body: Record<string, unknown>) => asLogin<{ result: T; userId?: string }>("/api/replica/", body, {}, "", who).then((x) => {
      // The login became the one in use (or another signed in): its own refresh takes over.
      if (othersCancel || accountLock || quitting || activeUserId === userId || replica?.userId === userId || (x.userId && x.userId !== userId)) throw new Error("Another login was opened.");
      return x.result;
    });
    await fillCopy(m, call);
    const changed = await followCopy(m, call, { shared: admin || catalogueDue(m.meta("replica_shared_at"), Date.now()) });
    if (changed > 1000) logCopy(`copy updated (${admin ? "Super Admin" : "business"}, not in use): ${changed} changes`);
  } finally {
    try { m.close(); } catch { /* closed */ }
  }
}

/** Every other login saved here, one after the other: the copies of both are on this computer and current when the login is switched. */
function refreshOthers(): Promise<void> | void {
  if (othersBusy || quitting || online === false || accountLock) return;
  othersBusy = (async () => {
    for (const a of savedAccounts(secrets)) {
      if (quitting || othersCancel || accountLock) break;
      // The login in use has its own refresh; one still being copied is not slowed down (asked again a minute later).
      if (a.id === activeUserId || a.id === replica?.userId) continue;
      if (replicaBusy) { setTimeout(() => void refreshOthers(), 60_000); break; }
      if (Date.now() < (othersRetry.get(a.id)?.until ?? 0)) continue;
      try {
        await refreshOther(a.id);
        othersRetry.delete(a.id);
      } catch (e) {
        if (/^Another login was opened/.test(errorText(e))) continue;
        const failures = (othersRetry.get(a.id)?.failures ?? 0) + 1;
        othersRetry.set(a.id, { failures, until: Date.now() + Math.min(6 * 3_600_000, OTHERS_EVERY_MS * 2 ** Math.min(failures, 4)) });
        logCopy(`copy of ${a.username || a.id} (not in use): ${errorText(e)}`);
      }
    }
  })().finally(() => { othersBusy = null; });
  return othersBusy;
}

/** The login in use changes: its copy opens, the previous one's closes, and each login's data stays in its own copy. */
async function activateAccount(userId: string) {
  accountLock = true;
  othersCancel = true;
  try {
    const old = replica;
    replica = null;
    caughtUpFrom = 0;
    if (replicaBusy) await replicaBusy.catch(() => undefined);
    if (othersBusy) await othersBusy.catch(() => undefined);
    try { old?.m.close(); } catch { /* closed */ }
    if (device?.user && device.user.id !== userId) device.signOut();
    cookies.clear();
    for (const [k, v] of readJar(secrets, userId)) cookies.set(k, v);
    console.log(`[switch] ${userId}: ${cookies.size} saved cookie(s)${cookies.size ? "" : " - none, the password is needed"}`);
    activeUserId = userId;
    pageBranch = "";
    prefetchedAt = 0;
    replicaNote = null;
    replicaError = null;
    secrets.set(LAST_USER_KEY, userId);
    resumeDeviceUser();
  } finally {
    othersCancel = false;
    accountLock = false;
  }
  void refreshReplica(true);
  // The login that was in use is now one of the others.
  setTimeout(() => void refreshOthers(), 30_000);
  pushStatus();
}

const adminCache = (userId: string) => new AdminCache(join(appData, "admin-cache", safeName(userId)), {
  encrypt: (text) => safeStorage.encryptString(text),
  decrypt: (data) => safeStorage.decryptString(data),
});
let prefetchedAt = 0;
/** The login whose screens are being saved now: one run at a time, so nothing is asked twice. */
let prefetchingFor = "";
/** Asks each Super Admin screen's first questions and keeps the answers, so the screens open without internet. */
async function prefetchAdmin(userId: string) {
  if (prefetchingFor === userId) return;
  prefetchingFor = userId;
  try {
    const cache = adminCache(userId);
    let saved = 0;
    for (const [path, body] of adminPrefetch(new Date().getFullYear())) {
      if (quitting || online === false || signedInOwner() !== userId) break;
      const text = JSON.stringify(body);
      const res = await sendPage(path, "POST", pageHeaders({ "Content-Type": "application/json" }), text, false);
      const key = adminReadKey(path, text);
      if (res.status === 200 && key) { try { cache.save(key, res.body); saved++; } catch (e) { logCopy(`admin answer not saved: ${errorText(e)}`); } }
    }
    logCopy(`Super Admin screens saved for offline: ${saved}`);
  } finally {
    if (prefetchingFor === userId) prefetchingFor = "";
  }
}

/** What happened to this computer's copy, for support (the app's own folder, copy.log). */
function logCopy(line: string) {
  try {
    const file = join(appData, "copy.log");
    if (existsSync(file) && statSync(file).size > 200_000) writeFileSync(file, "");
    appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
  } catch { /* no log */ }
}
const errorText = (e: unknown) => (e instanceof Error ? `${e.message} ${String((e as { cause?: unknown }).cause ?? "")}`.trim() : String(e));

/** Brings the copy up to date, including a run asked for while one was on. */
async function catchUp() {
  await refreshReplica();
  if (replicaBusy) await replicaBusy;
}

/** A read the local copy may answer now (else MAVIN.pk answers it). */
async function localRead(a: unknown): Promise<{ local: true; rows: Record<string, unknown>[] } | { local: false }> {
  const o = a as { sql?: unknown; params?: unknown; userId?: unknown; branch?: unknown; entry?: unknown };
  const r = replica;
  if (typeof o?.sql !== "string") return { local: false };
  // Same login and branch as the page. Another one (or none yet): its copy is opened and brought up to date.
  if (!r || o.userId !== r.userId || (!r.admin && String(o.branch ?? "") !== r.branch)) {
    if (o.userId && !replicaBusy && online !== false && Date.now() - lastCopyRun > 15_000) void refreshReplica();
    return { local: false };
  }
  if (!copyReady(r.m)) return { local: false };
  const tables = r.m.tableNames();
  if (!readOnlySql(o.sql) || !answerableLocally(o.sql, copiedTables(r.m), tables)) return { local: false };
  if (entryFromCopy({ entry: o.entry === true, savesOnTheWay: savesOnTheWay.size, lastWriteAt, caughtUpFrom, now: Date.now() })) {
    try {
      return { local: true, rows: r.m.query(o.sql, Array.isArray(o.params) ? o.params : []) };
    } catch {
      return { local: false };
    }
  }
  const catalogue = catalogueOnly(o.sql, tables);
  // Never while a save from here is not in the copy; the catalogue even while it catches up.
  const usable = () => replica === r && !savesOnTheWay.size && copyReady(r.m) && answerFromCopy({ savedNotYetCopied: savedNotYetCopied(r.m), catalogueOnly: catalogue, caughtUpFrom, now: Date.now(), catalogueAt: r.m.meta("replica_shared_at") });
  // Asking what changed costs the database a few records; MAVIN.pk answering the
  // screen can cost thousands. So a copy that is behind catches up first.
  // (While a bill saves in the background there is no wait: the next search must not pause.)
  if (!usable() && online !== false && !savesOnTheWay.size) await Promise.race([catchUp(), new Promise((done) => setTimeout(done, CATCH_UP_WAIT_MS))]);
  else if (!copyFresh(caughtUpFrom, Date.now()) && !replicaBusy) void refreshReplica();
  if (!usable()) return { local: false };
  try {
    return { local: true, rows: r.m.query(o.sql, Array.isArray(o.params) ? o.params : []) };
  } catch {
    return { local: false };
  }
}

/** A Radiology Centre has no stock or sales lists kept for offline selling. */
const quietDevice = () => Boolean(device?.provisioned) && device.businessType === "radiology_center";
let lastSyncRun = 0;
let lastCopyRun = 0;

let syncing: Promise<void> | null = null;
let syncFailures = 0;
let syncRetryAt = 0;
/** The offline billing lists: what the running sync is doing, and how the last one ended. */
let salesNote: string | null = null;
let salesResult: { at: string; ok: boolean; message: string } | null = null;
function salesEnded(ok: boolean, message: string) {
  salesNote = null;
  salesResult = { at: new Date().toISOString(), ok, message };
  if (!ok) logCopy(`sales sync failed: ${message}`);
  pushStatus();
}
function salesProgress(note: string) { salesNote = note; pushStatus(); }
/** Since when the offline lists are wholly up to date: the older of the billing engine's last sync and the product list's last refresh (null: never). */
function salesListsAt(): string | null {
  const engine = device.lastSyncOk;
  if (!mirror || !engine) return engine;
  const list = mirror.meta("refreshed_at");
  return !list || Date.parse(list) < Date.parse(engine) ? list : engine;
}

/** Sends pending sales, downloads changes, and refreshes the offline copy. Called when there is a
 * reason to (core/syncPolicy.ts); `force` ("Sync now", back online) ignores the back-off after a failure. */
function syncAll(force = false): Promise<void> {
  if (!syncing) {
    syncing = (async () => {
      if (!device?.provisioned || quitting || (!force && (online === false || Date.now() < syncRetryAt))) return;
      lastSyncRun = Date.now();
      const startedAt = lastSyncRun;
      const startedSync = new Date(startedAt - 1000).toISOString();
      // Worth a line in copy.log when it goes well: asked for, after a failure, or the first in hours.
      const worthNoting = force || syncFailures > 0 || mirrorFailures > 0 || copyBehind(salesListsAt(), startedAt);
      let thrown = "";
      const r = await device.sync({ manual: force, onChanges: (n) => salesProgress(`Updating offline billing: ${n.toLocaleString("en-PK")} changes so far…`) })
        .catch((e) => { thrown = errorText(e); console.error("[sync]", thrown); return null; });
      // A save from here that MAVIN.pk held or refused: its rows in the copy were never made there; read the copy again.
      if (r && replica && !replica.admin && device.refusedCallsSince(startedSync) > 0) {
        restartCopy(replica.m);
        void refreshReplica();
      }
      if (!r || r.error) {
        syncRetryAt = Date.now() + Math.min(3_600_000, 60_000 * 2 ** Math.min(syncFailures++, 6));
        if (r?.error) console.error("[sync]", r.error);
        salesEnded(false, r?.error ?? (thrown || "The sync stopped."));
        return;
      }
      syncFailures = 0;
      syncRetryAt = 0;
      // A Radiology Centre has no stock or sales lists to refresh: its local copy follows only what changed.
      if (quietDevice()) { overlay(); salesEnded(true, "Sync finished."); return; }
      let problem = "";
      // The product list still waiting out an earlier failure: that result stands.
      const waiting = !force && Date.now() < mirrorRetryAt;
      let records = 0;
      const page = (t: string, off: number, since?: string | null) => device.mirrorPage(t, off, since).then((x) => {
        records += x.rows.length;
        if (records > 1000) salesProgress(`Updating this computer's product list: ${records.toLocaleString("en-PK")} records so far…`);
        return x;
      });
      const due = force || Date.now() - lastMirror > MIRROR_EVERY_MS || (mirror !== null && copyBehind(mirror.meta("refreshed_at"), Date.now()));
      if (mirror && due && (force || Date.now() >= mirrorRetryAt)) {
        try {
          await mirror.refresh(MIRROR_TABLES, page);
          lastMirror = Date.now();
          mirrorFailures = 0;
          mirrorRetryAt = 0;
        } catch (e) {
          mirrorRetryAt = Date.now() + Math.min(3_600_000, MIRROR_EVERY_MS * 2 ** Math.min(mirrorFailures++, 4));
          console.error("[mirror] refresh", e instanceof Error ? e.message : e);
          overlay();
          salesEnded(false, `The product list on this computer could not be updated: ${errorText(e)}`);
          return;
        }
      }
      // Recent sales, purchases and cash: on the same rhythm, and at once after
      // sales were sent (they then show from the server's own rows).
      if (mirror && (force || Date.now() >= mirrorRetryAt) && (due || r.pushed > 0 || Date.now() - lastHistory > MIRROR_EVERY_MS)) {
        try {
          await mirror.refreshHistory(HISTORY_TABLES, page);
          lastHistory = Date.now();
        } catch (e) {
          mirrorRetryAt = Date.now() + Math.min(3_600_000, MIRROR_EVERY_MS * 2 ** Math.min(mirrorFailures++, 4));
          console.error("[mirror] history", e instanceof Error ? e.message : e);
          problem = `Recent bills on this computer could not be updated: ${errorText(e)}`;
        }
      }
      overlay();
      if (problem) salesEnded(false, problem);
      else if (!waiting) {
        if (worthNoting) logCopy(`sales sync done: ${r.pushed} sent, ${r.changes} changes, ${Math.round((Date.now() - startedAt) / 1000)} s`);
        salesEnded(true, "Sync finished.");
      } else { salesNote = null; pushStatus(); }
    })().finally(() => { syncing = null; });
  }
  return syncing;
}

/** The regular local check: syncs when something waits to be sent (or the allowance is
 * ending), and every few hours so the offline billing lists stay current whoever is signed in. */
function syncIfNeeded() {
  if (!device?.provisioned || quitting) return;
  const now = Date.now();
  const waiting = syncNeeded({ hasUnsent: device.hasUnsent, allowanceEndsAt: device.grant()?.expiresAt, lastSyncAt: lastSyncRun, now });
  const listsDue = !quietDevice() && online !== false
    && (salesSyncDue({ lastOkAt: salesListsAt(), lastRunAt: lastSyncRun, now })
      // The product list failed after the rest went well: tried again too.
      || (mirrorFailures > 0 && now >= mirrorRetryAt && now - lastSyncRun >= SALES_SYNC_RETRY_MS));
  if (waiting || listsDue) void syncAll(false);
}

/** Something was saved online from here: the offline stock and prices catch up once the saves pause. */
let afterSave: ReturnType<typeof setTimeout> | null = null;
function syncAfterSave() {
  if (!device?.provisioned || quietDevice()) return;
  if (afterSave) clearTimeout(afterSave);
  afterSave = setTimeout(() => void syncAll(false), AFTER_SAVE_MS);
}

/** Bumped whenever the open login copy takes in changes. */
let copyVersion = 0;
const counted = new Map<string, { stamp: string; products: number; shared: number }>();
/** How many products a copy on this computer holds, counted again only when the copy changed. */
function productCounts(m: Mirror, stamp: string) {
  const known = counted.get(m.path);
  if (known?.stamp === stamp) return { products: known.products, shared: known.shared };
  try {
    const r = m.query(`SELECT COUNT(*) AS n, COALESCE(SUM(tenant_id IS NULL), 0) AS shared FROM products WHERE deleted_at IS NULL`, [])[0];
    const now = { stamp, products: Number(r?.n ?? 0), shared: Number(r?.shared ?? 0) };
    counted.set(m.path, now);
    return { products: now.products, shared: now.shared };
  } catch { return null; }
}

function statusNow() {
  const s = device ? device.status() : { provisioned: false as const };
  const now = Date.now();
  return {
    ...s, online, server: API_BASE, appVersion: app.getVersion(),
    passwordLoginRequired,
    copyRefreshedAt: (replica && copyReady(replica.m) ? replica.m.meta("replica_followed_at") : null) ?? mirror?.meta("refreshed_at") ?? null,
    /** The local copy of the business: complete (screens read it), or being copied. */
    localCopy: replica ? {
      ready: copyReady(replica.m), note: replicaNote, error: replicaError, updatedAt: replica.m.meta("replica_followed_at"), catalogueAt: replica.m.meta("replica_shared_at"), admin: replica.admin,
      behind: copyReady(replica.m) && copyBehind(replica.m.meta("replica_shared_at"), now),
      ...(copyReady(replica.m) ? productCounts(replica.m, `${copyVersion}|${replica.m.meta("replica_filled_at")}`) : null),
    } : null,
    /** The offline billing lists of this computer's device. */
    salesCopy: device?.provisioned && !quietDevice() ? {
      note: salesNote, result: salesResult, behind: copyBehind(salesListsAt(), now),
      ...(mirror?.meta("refreshed_at") ? productCounts(mirror, String(mirror.meta("refreshed_at"))) : null),
    } : null,
    /** The Super Admin's billing changes waiting to be sent, and any MAVIN.pk refused. */
    billing: billingBook && signedInOwner() === billingBook.userId ? billingBook.book.status() : null,
    /** A newer version: being downloaded, or ready (installed when the app is closed). */
    update,
  };
}
function pushStatus() { if (win && !win.isDestroyed()) win.webContents.send("mavin:status", statusNow()); }

// ── PIN lock screen ───────────────────────────────────────────────────────

let lockWin: BrowserWindow | null = null;
/** The PIN screen was opened from the app to switch login (the app's window is hidden meanwhile). */
let switching = false;

/** Switching was given up: the login in use is back. */
function endSwitch() {
  if (!switching) return;
  switching = false;
  pinUnlocked = true;
  if (win && !win.isDestroyed()) { win.show(); win.focus(); }
}

function createPinWindow() {
  if (lockWin && !lockWin.isDestroyed()) {
    lockWin.show();
    lockWin.focus();
    return;
  }
  lockWin = new BrowserWindow({
    width: 440,
    height: 600,
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: "MAVIN Offline Login",
    backgroundColor: "#0f172a",
    frame: false,
    modal: true,
    show: false,
    webPreferences: { preload: join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false },
  });
  lockWin.removeMenu();
  lockWin.on("closed", () => { lockWin = null; endSwitch(); });
  lockWin.once("ready-to-show", () => { lockWin?.show(); lockWin?.focus(); });
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    html, body { margin: 0; height: 100%; font-family: Arial, sans-serif; background: radial-gradient(circle at top, #1f2937, #0f172a 55%, #020817); color: #e5e7eb; }
    body { display: flex; align-items: center; justify-content: center; }
    .panel { width: 380px; padding: 28px 24px 22px; border-radius: 18px; background: rgba(15,23,42,0.82); border: 1px solid rgba(148,163,184,0.25); box-shadow: 0 18px 42px rgba(15,23,42,0.55); }
    h1 { margin: 0 0 14px; font-size: 18px; letter-spacing: 0.02em; text-align: center; }
    .subtitle { margin: 0 0 6px; color: #cbd5e1; text-align: center; font-size: 13px; }
    .who { margin: 0 0 4px; text-align: center; font-size: 15px; font-weight: 700; color: #f8fafc; min-height: 20px; }
    .accounts { display: none; flex-wrap: wrap; gap: 8px; justify-content: center; margin: 12px 0 4px; }
    .pin-wrap { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 18px 0 16px; }
    input { width: 100%; height: 54px; border-radius: 12px; border: 1px solid rgba(148,163,184,0.4); background: rgba(15,23,42,0.7); color: white; text-align: center; font-size: 26px; font-weight: 700; outline: none; }
    input:focus { border-color: #60a5fa; box-shadow: 0 0 0 2px rgba(96,165,250,0.3); }
    .error { min-height: 20px; margin: 0 0 14px; color: #fca5a5; font-size: 12px; text-align: center; }
    button { width: 100%; border: none; border-radius: 10px; background: linear-gradient(135deg, #2563eb, #38bdf8); color: white; font-weight: 700; padding: 12px 14px; cursor: pointer; }
    button.secondary { margin-top: 10px; background: rgba(148,163,184,0.12); border: 1px solid rgba(148,163,184,0.25); }
    button.acct { width: auto; padding: 8px 14px; font-size: 13px; background: rgba(148,163,184,0.12); border: 1px solid rgba(148,163,184,0.3); }
    button.acct.on { background: linear-gradient(135deg, #2563eb, #38bdf8); border-color: transparent; }
    #cancel { display: none; }
  </style></head><body><div class="panel"><h1>MAVIN Offline</h1><p class="subtitle">Choose your account and enter its 4-digit PIN</p><div id="accounts" class="accounts"></div><p id="who" class="who"></p><form id="pin-form"><div class="pin-wrap"><input type="password" inputmode="numeric" maxlength="1" aria-label="Digit 1"><input type="password" inputmode="numeric" maxlength="1" aria-label="Digit 2"><input type="password" inputmode="numeric" maxlength="1" aria-label="Digit 3"><input type="password" inputmode="numeric" maxlength="1" aria-label="Digit 4"></div><div id="error" class="error"></div><button type="submit">Unlock</button><button type="button" class="secondary" id="password-mode">Use password instead</button><button type="button" class="secondary" id="cancel">Cancel</button></form></div><script>
    const inputs = [...document.querySelectorAll('.pin-wrap input')];
    const error = document.getElementById('error');
    const form = document.getElementById('pin-form');
    const list = document.getElementById('accounts');
    const who = document.getElementById('who');
    let selected = null;
    const collect = () => inputs.map((i) => i.value).join('');
    const focusNext = (target) => { const idx = inputs.indexOf(target); if (idx < inputs.length - 1) inputs[idx + 1].focus(); }
    inputs.forEach((input, idx) => {
      input.addEventListener('input', (e) => { e.target.value = e.target.value.replace(/[^0-9]/g, '').slice(0, 1); if (e.target.value) focusNext(e.target); });
      input.addEventListener('keydown', (e) => { if (e.key === 'Backspace' && !e.target.value && idx > 0) inputs[idx - 1].focus(); });
      input.addEventListener('paste', (e) => {
        e.preventDefault();
        const text = (e.clipboardData || window.clipboardData).getData('text').replace(/[^0-9]/g, '').slice(0, 4);
        text.split('').forEach((d, i) => { if (inputs[i]) inputs[i].value = d; });
        let last = inputs[0];
        for (const item of inputs) if (item.value) last = item;
        last.focus();
      });
    });
    function choose(a) {
      selected = a.id;
      who.textContent = a.name + ' (' + a.role + (a.business ? ', ' + a.business : '') + ')';
      for (const b of list.children) b.classList.toggle('on', b.dataset.id === a.id);
      inputs.forEach((i) => { i.value = ''; });
      error.textContent = '';
      inputs[0].focus();
    }
    window.mavinDesktop.lockAccounts().then((r) => {
      const v = r && r.ok ? r.value : { accounts: [], selected: null, switching: false };
      v.accounts.forEach((a) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'acct'; b.dataset.id = a.id; b.textContent = a.name;
        b.addEventListener('click', () => choose(a));
        list.appendChild(b);
      });
      list.style.display = v.accounts.length > 1 ? 'flex' : 'none';
      if (v.switching) document.getElementById('cancel').style.display = 'block';
      const first = v.accounts.find((a) => a.id === v.selected) || v.accounts[0];
      if (first) choose(first); else who.textContent = 'No account has a PIN on this computer.';
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pin = collect();
      if (!selected) { error.textContent = 'Choose an account.'; return; }
      if (!/^[0-9]{4}$/.test(pin)) { error.textContent = 'Enter all 4 digits.'; return; }
      try {
        const result = await window.mavinDesktop.unlockAccount({ userId: selected, pin: pin });
        if (!result || !result.ok) throw new Error(result?.error || 'Incorrect PIN.');
      } catch (err) { error.textContent = err && err.message ? String(err.message) : 'Incorrect PIN.'; inputs.forEach((i) => { i.value = ''; }); inputs[0].focus(); }
    });
    document.getElementById('password-mode').addEventListener('click', async () => {
      try { await window.mavinDesktop.usePasswordInstead(); } catch { /* no-op */ }
    });
    document.getElementById('cancel').addEventListener('click', async () => {
      try { await window.mavinDesktop.cancelSwitch(); } catch { /* no-op */ }
    });
  </script></body></html>`;
  lockWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

/** The page forgets which login it shows (every login stays saved here); it then asks this app for the session of the login in use. */
async function forgetPageLogin(w: BrowserWindow) {
  await w.webContents.executeJavaScript(`try { localStorage.removeItem("pharmacy-auth-session"); localStorage.removeItem("hs-desktop-session"); sessionStorage.clear(); } catch {}`).catch(() => undefined);
}

function showWindow() {
  if (quitting) return;
  // Locked: opening the app again shows the PIN screen, never the business behind it.
  if (lockNeeded() && !pinUnlocked && !passwordLoginRequired) { createPinWindow(); return; }
  if (!win || win.isDestroyed()) { createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1366, height: 860, minWidth: 900, minHeight: 600, title: "MAVIN",
    webPreferences: { preload: join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, spellcheck: false },
  });
  win.removeMenu();
  win.on("closed", () => { win = null; });
  // The page holds the close while an invoice or purchase is still being saved.
  win.webContents.on("will-prevent-unload", (e) => {
    const choice = dialog.showMessageBoxSync(win!, {
      type: "warning", buttons: ["Wait", "Close anyway"], defaultId: 0, cancelId: 0, title: "Still saving",
      message: "An invoice or purchase is still being saved.", detail: "Closing now may leave it partly saved. It takes a few seconds.",
    });
    if (choice === 1) e.preventDefault();
  });
  // Inside the app only; MAVIN.pk links open in the browser.
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(`${APP_ORIGIN}/`)) { e.preventDefault(); if (/^https:\/\//.test(url)) void shell.openExternal(url); } });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  if (process.env.MAVIN_DEBUG === "1") {
    win.webContents.on("console-message", (e) => console.log(`[page] ${e.message}`));
    win.webContents.on("did-fail-load", (_e, code, desc, url) => console.log(`[page] load failed ${code} ${desc} ${url}`));
    win.webContents.on("did-finish-load", () => console.log(`[page] loaded ${win?.webContents.getURL()}`));
    win.webContents.on("render-process-gone", (_e, d) => console.log(`[page] crashed ${d.reason}`));
  }
  win.webContents.on("did-finish-load", () => pushStatus());
  void win.loadURL(`${APP_ORIGIN}/dashboard/`);
}

/** mavin://app/<path>: the bundled web app (static files; folders serve index.html). */
function serveApp(req: Request): Promise<Response> {
  const url = new URL(req.url);
  let rel = decodeURIComponent(url.pathname).replace(/^\/+/, "");
  let file = normalize(join(webRoot, rel));
  if (!file.startsWith(normalize(webRoot))) return Promise.resolve(new Response("Not found", { status: 404 }));
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  else if (!existsSync(file) && existsSync(`${file}.html`)) file = `${file}.html`;
  if (!existsSync(file)) {
    rel = "404.html";
    file = join(webRoot, rel);
  }
  return net.fetch(pathToFileURL(file).toString());
}

// ── Validated calls from the page ─────────────────────────────────────────

const str = (v: unknown, max: number, what: string) => {
  if (typeof v !== "string" || !v.trim() || v.length > max) throw new Error(`Enter the ${what}.`);
  return v;
};
const optStr = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

function saleInput(v: unknown): SaleInput {
  const o = v as Record<string, unknown>;
  if (!o || !Array.isArray(o.lines) || o.lines.length < 1 || o.lines.length > 100) throw new Error("Add at least one product.");
  const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const editId = optStr(o.editOf, 64);
  return {
    lines: o.lines.map((l) => {
      const x = l as Record<string, unknown>;
      return { productId: str(x.productId, 64, "product"), unit: x.unit === "loose" ? "loose" : "pack", qty: Number(x.qty), bonusQty: num(x.bonusQty), discountPct: num(x.discountPct) };
    }),
    customerName: optStr(o.customerName, 120), customerPhone: optStr(o.customerPhone, 30), customerId: optStr(o.customerId, 64), measurementId: optStr(o.measurementId, 64),
    doctorName: optStr(o.doctorName, 120), doctorRegNo: optStr(o.doctorRegNo, 40),
    method: o.method === "credit" ? "credit" : "cash", paid: num(o.paid), billDiscountRs: num(o.billDiscountRs), charges: num(o.charges), tendered: Number(o.tendered),
    ...(editId ? { edit: { invoiceId: editId, original: originalInvoice(editId) } } : {}),
  };
}

/** An invoice as this computer's copy of the server's data has it (to edit it offline). */
function originalInvoice(id: string): OriginalInvoice | null {
  const inv = mirror?.query(`SELECT * FROM invoices WHERE id = ? AND deleted_at IS NULL`, [id])[0];
  const ident = device.identity;
  if (!inv || !ident) return null;
  const items = mirror!.query(`SELECT product_id, batch_no, qty, bonus_qty, sale_price, tax_pct FROM invoice_items WHERE invoice_id = ? AND deleted_at IS NULL`, [id]);
  const flag = (k: string) => Number(inv[k] ?? 0) === 1;
  return {
    invoiceNo: inv.invoice_no == null ? null : Number(inv.invoice_no),
    updatedAt: String(inv.updated_at ?? ""),
    date: String(inv.date),
    offlineRef: (inv.offline_ref as string | null) ?? null,
    fbrInvoiceNo: (inv.fbr_invoice_no as string | null) || null,
    editable: !flag("is_return") && !flag("is_memorized") && !flag("is_quotation") && String(inv.branch_id ?? ident.branchId) === ident.branchId,
    items: items.map((it) => ({
      productId: String(it.product_id), batchNo: (it.batch_no as string | null) ?? null, qty: Number(it.qty) || 0, bonusQty: Number(it.bonus_qty) || 0,
      salePrice: Number(it.sale_price) || 0, taxPct: Number(it.tax_pct) || 0,
    })),
  };
}


type Handler = (arg: unknown) => unknown;
const handlers: Record<string, Handler> = {
  status: () => statusNow(),
  request: (a) => pageRequest(a),
  /** The page signed in online: keep its session for offline sign-in and enrol the login on this device. */
  rememberSession: async (a) => {
    const o = a as { username?: unknown; password?: unknown; session?: { user?: { id?: unknown } }; pin?: unknown };
    const username = str(o?.username, 80, "username");
    const password = str(o?.password, 200, "password");
    const userId = String(o?.session?.user?.id ?? "");
    if (!userId) throw new Error("No session.");
    secrets.set(sessionKey(userId), JSON.stringify({ username: username.trim().toLowerCase(), session: o.session }));
    secrets.set(LAST_USER_KEY, userId);
    // The cookies of this sign-in belong to this login: kept under its name, so its copy can follow while another is in use.
    activeUserId = userId;
    try { writeJar(secrets, userId, cookies); } catch { /* kept for this run */ }
    setTimeout(() => void refreshOthers(), 20_000);
    passwordLoginRequired = false;
    // The password was just accepted: that unlocks, as the PIN does.
    pinUnlocked = true;
    if (typeof o?.pin === "string" && /^\d{4}$/.test(o.pin.trim())) setPin(secrets, userId, o.pin.trim());
    // This login's copy is brought up to date at once, the shared catalogue included.
    prefetchedAt = 0;
    void refreshReplica(true);
    if (device.provisioned) {
      await device.signIn(username, password).catch((e) => console.error("[enrol]", e instanceof Error ? e.message : e));
      void syncAll(true);
    }
    return { provisioned: device.provisioned };
  },
  /** Whether the login in use has its own PIN. */
  hasSavedPin: () => hasPin(secrets, activeUserId ?? lastUser()),
  setPin: (a) => {
    const o = a as { userId?: unknown; pin?: unknown } | string | null | undefined;
    const pin = typeof o === "string" ? o : String((o as { pin?: unknown } | null)?.pin ?? "").trim();
    const userId = activeUserId ?? lastUser() ?? device?.user?.id ?? "";
    const asked = typeof o === "object" && o && typeof o.userId === "string" ? o.userId : userId;
    if (asked !== userId) throw new Error("A PIN is set only for the login in use.");
    setPin(secrets, userId, pin);
    pinUnlocked = true;
    return { ok: true };
  },
  clearPin: () => {
    const userId = activeUserId ?? lastUser();
    if (userId) clearPin(secrets, userId);
    return { ok: true };
  },
  /** The PIN screen: the logins that have a PIN on this computer. */
  lockAccounts: () => ({
    accounts: savedAccounts(secrets).filter((a) => a.hasPin).map((a) => ({ id: a.id, name: a.name, role: a.role, business: a.business })),
    selected: lastUser(),
    switching,
  }),
  /** The PIN screen: a login's own PIN opens that login (also in place of the one in use). */
  unlockAccount: async (a) => {
    const o = a as { userId?: unknown; pin?: unknown };
    const userId = str(o?.userId, 80, "account");
    if (!savedAccounts(secrets).some((x) => x.id === userId)) throw new Error("This account is not saved on this computer.");
    checkPin(secrets, userId, String(o?.pin ?? "").trim());
    const wasSwitching = switching;
    switching = false;
    const changed = userId !== activeUserId;
    if (changed) await activateAccount(userId);
    else { secrets.set(LAST_USER_KEY, userId); resumeDeviceUser(); }
    pinUnlocked = true;
    passwordLoginRequired = false;
    // The main window first: closing the only window quits the app.
    if (!win || win.isDestroyed()) createWindow();
    else if (changed || wasSwitching) { await forgetPageLogin(win); if (!win.isDestroyed()) { void win.loadURL(`${APP_ORIGIN}/dashboard/`); win.show(); win.focus(); } }
    showWindow();
    if (lockWin && !lockWin.isDestroyed()) lockWin.close();
    return { ok: true, userId };
  },
  /** From the app: the window is hidden and the PIN screen offers every login saved here. */
  switchAccount: () => {
    switching = true;
    pinUnlocked = false;
    win?.hide();
    createPinWindow();
    return true;
  },
  cancelSwitch: () => {
    endSwitch();
    if (lockWin && !lockWin.isDestroyed()) lockWin.close();
    return { ok: true };
  },
  usePasswordInstead: () => {
    const wasSwitching = switching;
    switching = false;
    passwordLoginRequired = true;
    if (!win || win.isDestroyed()) createWindow();
    else if (wasSwitching) { const w = win; void forgetPageLogin(w).finally(() => { if (!w.isDestroyed()) void w.loadURL(`${APP_ORIGIN}/dashboard/`); }); }
    showWindow();
    if (lockWin && !lockWin.isDestroyed()) lockWin.close();
    return { ok: true };
  },
  /** The page has no signed-in user: the session of the login last signed in here (no
   * password asked), unless a PIN is set and not entered yet, or a password was asked for. */
  resumeSession: (a) => {
    if (passwordLoginRequired || (lockNeeded() && !pinUnlocked)) return null;
    // `a`: the user the page is already signed in as (a login from before 0.3.8 was not remembered here).
    const userId = secrets.get(LAST_USER_KEY) || (typeof a === "string" ? a : "");
    const saved = userId ? secrets.get(sessionKey(userId)) : null;
    if (!userId || !saved) return null;
    secrets.set(LAST_USER_KEY, userId);
    resumeDeviceUser();
    try { return (JSON.parse(saved) as { session: unknown }).session ?? null; } catch { return null; }
  },
  /** Signed out on purpose: the next opening asks for the password again, and this login's saved cookies go. */
  signOut: () => {
    // Switching with a password: the login in use stays saved.
    if (passwordLoginRequired) return { ok: true };
    secrets.del(LAST_USER_KEY);
    if (activeUserId) secrets.del(jarKey(activeUserId));
    cookies.clear();
    activeUserId = null;
    device?.signOut();
    return { ok: true };
  },
  /** Every login saved on this computer, and which one is in use. */
  accounts: () => savedAccounts(secrets).map((a) => ({ ...a, active: a.id === activeUserId })),
  /** Sign in without internet: the device checks the password against its saved check, within its offline allowance. */
  offlineSignIn: async (a) => {
    const o = a as Record<string, unknown>;
    if (!device.provisioned) throw new Error("This computer is not set up for offline use yet. Connect to the internet and sign in.");
    const user = await device.signIn(str(o?.username, 80, "username"), str(o?.password, 200, "password"));
    const saved = secrets.get(sessionKey(user.id));
    if (!saved) throw new Error("Sign in once while online on this computer, then you can sign in offline.");
    passwordLoginRequired = false;
    if (user.id !== activeUserId) await activateAccount(user.id);
    secrets.set(LAST_USER_KEY, user.id);
    return (JSON.parse(saved) as { session: unknown }).session;
  },
  provision: async (a) => {
    const o = a as Record<string, unknown>;
    const r = await device.provision(str(o?.username, 80, "username"), str(o?.password, 200, "password"), { name: optStr(o?.name, 60) ?? undefined });
    openMirror();
    await syncAll(true);
    return r;
  },
  requestDeviceReenrol: async () => {
    const identity = device.identity;
    if (!identity) throw new Error("This computer has no offline device to restore.");
    const secret = secrets.get(`device-secret-${identity.deviceId}`);
    if (!secret) throw new Error("The device key is missing from this Windows account. Restore the key first.");
    const r = await asLogin<{ result: { requestId: string; email: string } }>("/api/offline/", { action: "deviceReenrolRequest", protocol: PROTOCOL_VERSION }, { "X-Mavin-Device": `${identity.deviceId}:${secret}` });
    return r.result;
  },
  confirmDeviceReenrol: async (a) => {
    const identity = device.identity;
    if (!identity) throw new Error("This computer has no offline device to restore.");
    const secret = secrets.get(`device-secret-${identity.deviceId}`);
    if (!secret) throw new Error("The device key is missing from this Windows account. Restore the key first.");
    const r = await asLogin<{ result: { grant: import("../../src/offline/protocol").SignedGrant } }>("/api/offline/", {
      action: "deviceReenrolConfirm", protocol: PROTOCOL_VERSION, requestId: str((a as { requestId?: unknown })?.requestId, 32, "request"), code: str((a as { code?: unknown })?.code, 6, "code"),
    }, { "X-Mavin-Device": `${identity.deviceId}:${secret}` });
    device.acceptReenrol(r.result.grant);
    await syncAll(true);
    return statusNow();
  },
  /** The Super Admin has read why billing changes were refused. */
  dismissBillingProblems: () => {
    billingBook?.book.dismissProblems();
    pushStatus();
    return statusNow();
  },
  /** The device key is lost: the signed-in owner asks for a code by email... */
  requestDeviceKey: async () => {
    const identity = device.identity;
    if (!identity) throw new Error("This computer has no offline device to restore.");
    const r = await asLogin<{ result: { requestId: string; email: string } }>("/api/offline/", { action: "deviceKeyRequest", protocol: PROTOCOL_VERSION, deviceId: identity.deviceId });
    return r.result;
  },
  /** ...and with it gets a new key for the same device, so its unsent sales go through. */
  confirmDeviceKey: async (a) => {
    const identity = device.identity;
    if (!identity) throw new Error("This computer has no offline device to restore.");
    const r = await asLogin<{ result: { secret: string; grant: import("../../src/offline/protocol").SignedGrant | null } }>("/api/offline/", {
      action: "deviceKeyConfirm", protocol: PROTOCOL_VERSION, deviceId: identity.deviceId,
      requestId: str((a as { requestId?: unknown })?.requestId, 32, "request"), code: str((a as { code?: unknown })?.code, 6, "code"),
    });
    device.acceptNewKey(r.result.secret, r.result.grant);
    await syncAll(true);
    return statusNow();
  },
  /** Offline: the local copy of the business (the login's own when complete, else the offline sales copy). */
  query: (a) => {
    const o = a as { sql?: unknown; params?: unknown };
    const sql = str(o?.sql, 20000, "query");
    const params = Array.isArray(o?.params) ? o.params : [];
    const owner = signedInOwner();
    if (owner) {
      const copy = ownerCopy(owner);
      if (!copy) throw new Error("This computer's copy is not complete yet. Connect to the internet once and let it finish.");
      // A list it does not keep would read as empty: say so instead.
      if (!answerableLocally(sql, copiedTables(copy), copy.tableNames())) throw new Error("This needs the internet: this computer keeps the catalogue and the admin lists only.");
      return copy.query(sql, params);
    }
    let m = offlineCopy() ?? (replica && !replica.admin && copyReady(replica.m) ? replica.m : mirror);
    // The sales copy is refreshed with every sync: products and stock come from it when the login's copy is old.
    if (mirror && m && m !== mirror && salesCopyNewer(mirror.meta("refreshed_at"), m.meta("replica_followed_at")) && answerableLocally(sql, new Set(SALES_COPY_TABLES), m.tableNames())) m = mirror;
    if (!m) throw new Error("This computer has no offline copy yet. Connect to the internet.");
    return m.query(sql, params);
  },
  /** Online: answered from the local copy when it can be (fast), else the page asks MAVIN.pk. */
  read: (a) => localRead(a),
  createSale: (a) => {
    const r = device.createSale(saleInput(a));
    overlay();
    pushStatus();
    if (online) void syncAll(false);
    return { saleId: r.sale.saleId, offlineRef: r.sale.offlineRef, totals: r.sale.totals, receipt: r.receipt };
  },
  /** Offline: a save in the distribution or electronics module, made on this login's local copy and queued for MAVIN.pk. */
  moduleCall: async (a) => {
    const o = a as { module?: unknown; fn?: unknown; args?: unknown };
    const mod = String(o?.module ?? "");
    const fn = String(o?.fn ?? "");
    if (!callAllowed(mod, fn)) throw new Error("This cannot be saved offline. Connect to the internet.");
    const m = offlineCopy();
    if (!m) throw new Error("This computer has no complete copy of this business for your login yet. Connect to the internet once and let the copy finish.");
    const r = await device.moduleCall(m, mod as CallModule, fn, Array.isArray(o.args) ? o.args : []);
    markSaved();
    pushStatus();
    if (online) void syncAll(false);
    return r;
  },
  syncNow: async () => {
    // Both finished, the shared catalogue's own run included, before the answer says how it went.
    const copy = async () => { await refreshReplica(true); while (replicaBusy) await replicaBusy; };
    await Promise.all([syncAll(true), copy()]);
    return statusNow();
  },
  printText: (a) => printReceipt(str(a, 20000, "receipt")),
  printPage: (a) => printPage(a),
  printers: () => printerList(),
  printTest: () => printRulerTest(),
};

/** The PIN window (a data: page, not the app) may make only these calls. */
const LOCK_CALLS = new Set(["lockAccounts", "unlockAccount", "cancelSwitch", "usePasswordInstead"]);

for (const [name, fn] of Object.entries(handlers)) {
  ipcMain.handle(`mavin:${name}`, async (e, arg) => {
    const fromLock = Boolean(lockWin && !lockWin.isDestroyed() && e.sender === lockWin.webContents && LOCK_CALLS.has(name));
    if (!fromLock && !e.senderFrame?.url?.startsWith(`${APP_ORIGIN}/`)) return { ok: false, error: "Not allowed." };
    try {
      return { ok: true, value: await fn(arg) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
}

/** Windows' default printer, no dialog. */
function silentPrint(target: BrowserWindow, options: Electron.WebContentsPrintOptions): Promise<boolean> {
  return new Promise((resolve, reject) => target.webContents.print({ ...options, silent: true }, (ok, why) => (ok ? resolve(true) : reject(new Error(why === "cancelled" ? "Printing was cancelled." : `The printer did not take the job (${why || "no default printer"}).`)))));
}

async function printerList() {
  if (!win || win.isDestroyed()) throw new Error("No window.");
  return (await win.webContents.getPrintersAsync()).map((p) => ({ name: p.name, label: p.displayName || p.name }));
}

/** The page's print area (an invoice) at the paper size the page asks, on the default printer or the one it names. */
async function printPage(a: unknown) {
  const o = a as { widthMm?: unknown; heightMm?: unknown; printer?: unknown };
  const printer = typeof o?.printer === "string" ? o.printer : "";
  const mm = (v: unknown, d: number) => (typeof v === "number" && v > 0 && v < 2000 ? v : d);
  if (!win || win.isDestroyed()) throw new Error("No window.");
  const width = mm(o?.widthMm, 210), height = mm(o?.heightMm, 297);
  if (!app.isPackaged && process.env.MAVIN_NO_PRINT === "1") { console.log(`[print] page ${width}x${height} mm${printer ? ` on ${printer}` : ""}`); return true; }
  // Only a printer Windows lists is used.
  if (printer && !(await printerList()).some((p) => p.name === printer)) throw new Error(`The printer "${printer}" is not on this computer.`);
  return silentPrint(win, { ...(printer ? { deviceName: printer } : {}), printBackground: true, pageSize: { width: Math.round(width * 1000), height: Math.round(height * 1000) }, margins: { marginType: "custom", top: 0, bottom: 0, left: 0, right: 0 } });
}

/** Four short ruler slips on the default printer, each with another page setup (the ways receipts are sent), so a photo
 * of the four shows which of them leaves blank paper at the top. */
async function printRulerTest() {
  const ruler = (name: string, note: string) => {
    let marks = "";
    for (let cm = 0; cm <= 10; cm++) marks += `<div style="height:10mm;border-top:0.4mm solid #000;font-size:9px;line-height:1">${cm} cm from here</div>`;
    return `<!doctype html><meta charset="utf-8"><body style="margin:0;font:11px Arial,sans-serif;color:#000"><div style="border:0.4mm solid #000;padding:1mm"><b style="font-size:16px">${name}</b><br>${note}</div>${marks}<div style="border-top:0.4mm solid #000">END ${name}</div></body>`;
  };
  const variants: { name: string; note: string; css: string; pageSize: boolean }[] = [
    { name: "TEST A", note: "page 80 x 140 mm, no margin", css: "@page{margin:0}", pageSize: true },
    { name: "TEST B", note: "like receipts: size 80mm auto, margin 3mm", css: "@page{size:80mm auto;margin:3mm}", pageSize: true },
    { name: "TEST C", note: "like text receipts: margin 4mm, printer's own paper", css: "@page{margin:4mm}", pageSize: false },
    { name: "TEST D", note: "size 80 x 140 mm, no margin", css: "@page{size:80mm 140mm;margin:0}", pageSize: true },
  ];
  if (!app.isPackaged && process.env.MAVIN_NO_PRINT === "1") { console.log(`[print] ruler test x${variants.length}`); return true; }
  for (const v of variants) {
    const p = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
    try {
      await p.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(ruler(v.name, v.note).replace("<body", `<style>${v.css}</style><body`))}`);
      await silentPrint(p, { printBackground: true, ...(v.pageSize ? { pageSize: { width: 80000, height: 140000 }, margins: { marginType: "custom", top: 0, bottom: 0, left: 0, right: 0 } } : {}) });
    } finally {
      p.destroy();
    }
  }
  return true;
}

/** Prints a receipt text through a hidden window, on the default printer. */
async function printReceipt(text: string) {
  if (!app.isPackaged && process.env.MAVIN_NO_PRINT === "1") { console.log(`[print]\n${text}`); return true; }
  const p = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
  const esc = text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
  await p.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><style>@page{margin:4mm}body{margin:0;font:11px/1.35 Consolas,monospace;white-space:pre}</style><body>${esc}</body>`)}`);
  try {
    return await silentPrint(p, { printBackground: false });
  } finally {
    p.destroy();
  }
}

/** Is MAVIN.pk reachable? (any answer counts; no data is sent) */
async function probe() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    await fetch(`${API_BASE}/api/offline/`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}", signal: ctrl.signal });
    setOnline(true);
  } catch {
    setOnline(false);
  } finally {
    clearTimeout(timer);
  }
}

let timers: ReturnType<typeof setInterval>[] = [];

/** How often the copy is refreshed while the app is in use (core/syncPolicy.ts). */
let everyMs = syncInterval(undefined);
function readSyncInterval() {
  try { everyMs = syncInterval((JSON.parse(readFileSync(join(app.getPath("userData"), "settings.json"), "utf8")) as { syncIntervalSeconds?: unknown }).syncIntervalSeconds); } catch { /* no settings file: the usual interval */ }
}
/** A computer in use keeps its copy current, so screens read it; one left alone asks nothing. */
function refreshWhileInUse() {
  if (!win || win.isDestroyed() || quitting) return;
  // Left alone with the app open: the catalogue is still fetched every few hours.
  if (replica && !replica.admin && online !== false && copyReady(replica.m) && catalogueDue(replica.m.meta("replica_shared_at"), Date.now()) && Date.now() - lastCopyRun >= everyMs) { void refreshReplica(); return; }
  if (dueWhileInUse({ focused: win.isFocused(), idleSeconds: powerMonitor.getSystemIdleTime(), lastRunAt: lastCopyRun, now: Date.now(), everyMs })) void refreshReplica();
}

/** One backup a day of the offline database (sales not yet sent are in it), in <data folder>\backups. */
function dailyBackup() {
  if (quitting || !device?.provisioned) return;
  const dir = join(dataRoot, "backups");
  try {
    const newest = existsSync(dir) ? readdirSync(dir).filter((f) => /^mavin-.*\.db$/.test(f)).map((f) => statSync(join(dir, f)).mtimeMs).reduce((a, b) => Math.max(a, b), 0) : 0;
    if (Date.now() - newest < 24 * 3_600_000) return;
    device.backupNow("daily");
  } catch (e) {
    console.error("[backup]", e instanceof Error ? e.message : e);
  }
}

// ── Updates ───────────────────────────────────────────────────────────────

/** Where new versions are published (latest.yml, the installer and its
 * blockmap): a fixed address on mavin.pk that sends on to the file host. */
const UPDATE_FEED = "https://www.mavin.pk/downloads/windows/";
const UPDATE_EVERY_MS = 6 * 3_600_000;
let update: { version: string; ready: boolean } | null = null;

/** Installed app only: checks for a new version while online, downloads only
 * the parts that changed (blockmap), and installs it when the app is closed.
 * Never restarts the app by itself: a sale in progress is never interrupted,
 * and everything saved is in the database before the app closes. */
function startUpdates() {
  if (!app.isPackaged || process.env.MAVIN_NO_UPDATES === "1") return;
  autoUpdater.setFeedURL({ provider: "generic", url: UPDATE_FEED });
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = { info: () => undefined, warn: (m: unknown) => console.warn("[update]", m), error: (m: unknown) => console.error("[update]", m), debug: () => undefined };
  autoUpdater.on("update-available", (i) => { update = { version: i.version, ready: false }; pushStatus(); });
  autoUpdater.on("update-downloaded", (i) => { update = { version: i.version, ready: true }; pushStatus(); });
  autoUpdater.on("error", (e) => console.error("[update]", e instanceof Error ? e.message : e));
  const check = () => { if (online !== false && !quitting) autoUpdater.checkForUpdates().catch((e) => console.error("[update]", e instanceof Error ? e.message : e)); };
  setTimeout(check, 60_000);
  timers.push(setInterval(check, UPDATE_EVERY_MS));
}

if (primary) {
  app.whenReady().then(() => {
    protocol.handle("mavin", serveApp);
    loadCookies();
    device = new OfflineDevice({ dataRoot, publicKeyPem: readFileSync(publicKeyFile, "utf8"), appVersion: app.getVersion(), transport, secrets });
    openMirror();
    if (lockNeeded()) {
      createPinWindow();
    } else {
      resumeDeviceUser();
      createWindow();
    }
    const watchConnection = () => {
      // Windows says there is no network: nothing to ask. Online: saves and screens show whether it still works.
      if (!net.isOnline()) setOnline(false);
      else if (online !== true) void probe();
    };
    readSyncInterval();
    timers = [setInterval(syncIfNeeded, SYNC_CHECK_EVERY_MS), setInterval(watchConnection, PROBE_EVERY_MS), setInterval(pushStatus, PROBE_EVERY_MS), setInterval(refreshWhileInUse, 15_000), setInterval(() => void refreshOthers(), OTHERS_EVERY_MS)];
    // The other saved logins' copies, a little after the one in use has started.
    setTimeout(() => void refreshOthers(), 90_000);
    // Once at the start: what is waiting is sent and what changed meanwhile is fetched.
    void probe().then(() => syncAll(false));
    startUpdates();
    // The local copy of the business: filled once, then kept up to date.
    // A backup of the computer's own database once a day (the newest 10 are kept, in the data folder).
    setTimeout(dailyBackup, 3 * 60_000);
    timers.push(setInterval(dailyBackup, 3 * 3_600_000));
    setTimeout(() => void refreshReplica(), 5_000);
    // Back at the computer after a while: what changed elsewhere is fetched.
    app.on("browser-window-focus", () => {
      if (Date.now() - lastCopyRun > REFRESH_AFTER_AWAY_MS) void refreshReplica();
      if (!quietDevice() && Date.now() - lastSyncRun > REFRESH_AFTER_AWAY_MS) void syncAll(false);
    });
  });

  app.on("second-instance", () => { if (app.isReady()) showWindow(); });

  const shutdown = () => {
    if (quitting) return;
    quitting = true;
    for (const t of timers) clearInterval(t);
    if (afterSave) clearTimeout(afterSave);
    try { mirror?.close(); } catch { /* closed */ }
    billingBook?.book.close();
    try { replica?.m.close(); } catch { /* closed */ }
    try { device?.close(); } catch { /* the saved data is already on disk (WAL) */ }
  };
  app.on("window-all-closed", () => { shutdown(); app.quit(); });
  app.on("before-quit", shutdown);
}

process.on("uncaughtException", (e) => { console.error("[main] uncaught", e); });
process.on("unhandledRejection", (e) => { console.error("[main] unhandled", e); });
