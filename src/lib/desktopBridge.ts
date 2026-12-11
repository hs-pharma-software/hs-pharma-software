/** The MAVIN desktop app (Electron) shows this same web app. Its preload
 * script exposes `window.mavinDesktop`; in a browser it is absent and none of
 * this changes anything. Online, server calls go through the desktop (which
 * keeps the session); offline, reads come from its read-only copy of this
 * business's data and cash sales go to its offline engine. */
import * as React from "react";

type Res<T> = { ok: true; value: T } | { ok: false; error: string };
export interface DesktopStatus {
  provisioned: boolean;
  online: boolean | null;
  deviceCode?: string;
  tenantName?: string | null;
  branchName?: string | null;
  allowanceEndsAt?: string | null;
  lastSyncOk?: string | null;
  lastError?: string | null;
  pending?: number;
  conflicts?: number;
  held?: number;
  rejected?: number;
  catalogReady?: boolean;
  copyRefreshedAt?: string | null;
  sellBlock?: string | null;
  server?: string;
  appVersion?: string;
  /** A newer app version: downloading, or ready (installed when the app is closed). */
  update?: { version: string; ready: boolean } | null;
  /** Password login is required before restoring the persisted renderer session. */
  passwordLoginRequired?: boolean;
  deviceRemoved?: boolean;
  /** The Super Admin's billing done without internet (desktop 0.4.1+). */
  billing?: { waiting: number; problems: { id: string; what: string; error: string }[]; copyAt: string | null } | null;
  /** The device key is lost, or MAVIN.pk refuses it (desktop 0.4.0+). */
  keyMissing?: boolean;
  /** The local copy of the business: complete (screens read it), or being copied (note). */
  localCopy?: { ready: boolean; note: string | null; error?: string | null; updatedAt?: string | null; /** When the shared catalogue was last asked for. */ catalogueAt?: string | null; /** The Super Admin's copy: catalogue and admin lists. */ admin?: boolean; /** Products it holds, and how many of them are the shared list's (desktop 0.4.2+). */ products?: number; shared?: number; behind?: boolean } | null;
  /** The offline billing lists of this computer's device (desktop 0.4.2+). */
  salesCopy?: { note: string | null; result: { at: string; ok: boolean; message: string } | null; behind: boolean; products?: number; shared?: number } | null;
}
export interface OfflineSaleInput {
  lines: { productId: string; unit: "pack" | "loose"; qty: number; bonusQty: number; discountPct: number }[];
  customerName: string | null;
  customerPhone: string | null;
  /** Narcotics: the prescribing doctor (required when the bill has one) and the PMDC number (optional). */
  doctorName?: string | null;
  doctorRegNo?: string | null;
  /** A customer of the business (needed for credit). */
  customerId: string | null;
  /** Cloth store: the customer's saved custom size on the bill. */
  measurementId?: string | null;
  /** cash: paid in full; credit: `paid` received now, the rest on the customer's account. */
  method: "cash" | "credit";
  paid: number;
  billDiscountRs: number;
  charges: number;
  tendered: number;
  /** Editing a saved invoice (its id); null for a new sale. */
  editOf: string | null;
}
export interface OfflineSaleResult { saleId: string; offlineRef: string | null; totals: { payable: number; change: number; tendered: number }; receipt: string }

interface Bridge {
  status(): Promise<Res<DesktopStatus>>;
  request(a: { path: string; method: string; body?: string; headers: Record<string, string> }): Promise<Res<{ status: number; body: string }>>;
  rememberSession(a: { username: string; password: string; session: unknown }): Promise<Res<{ provisioned: boolean }>>;
  offlineSignIn(a: { username: string; password: string }): Promise<Res<unknown>>;
  provision(a: { username: string; password: string; name?: string }): Promise<Res<{ deviceCode: string; tenantName: string; branchName: string }>>;
  requestDeviceReenrol(): Promise<Res<{ requestId: string; email: string }>>;
  confirmDeviceReenrol(a: { requestId: string; code: string }): Promise<Res<DesktopStatus>>;
  requestDeviceKey(): Promise<Res<{ requestId: string; email: string }>>;
  dismissBillingProblems?(): Promise<Res<DesktopStatus>>;
  confirmDeviceKey(a: { requestId: string; code: string }): Promise<Res<DesktopStatus>>;
  query(a: { sql: string; params: unknown[] }): Promise<Res<Record<string, unknown>[]>>;
  /** Online: the local copy's answer when it can give one (same login and branch, up to date), else { local: false }. */
  read?(a: { sql: string; params: unknown[]; userId: string | null; branch: string; entry?: boolean }): Promise<Res<{ local: true; rows: Record<string, unknown>[] } | { local: false }>>;
  createSale(a: OfflineSaleInput): Promise<Res<OfflineSaleResult>>;
  /** Offline: a distribution / electronics save made on this computer's copy (desktop 0.3+). */
  moduleCall?(a: { module: string; fn: string; args: unknown[] }): Promise<Res<{ result: unknown; offlineRef: string; callId: string }>>;
  syncNow(): Promise<Res<DesktopStatus>>;
  printText(text: string): Promise<Res<boolean>>;
  /** The page's print area on the default printer, without a dialog (desktop 0.3.10+), or on `printer` (desktop 0.5.1+). */
  printPage?(a: { widthMm: number; heightMm: number; marginMm: number; printer?: string }): Promise<Res<boolean>>;
  /** The printers Windows has on this computer (desktop 0.5.1+). */
  printers?(): Promise<Res<{ name: string; label: string }[]>>;
  /** Four ruler slips on the default printer, each with another page setup, to find where blank space at the top comes from (desktop 0.4.12+). */
  printTest?(): Promise<Res<boolean>>;
  /** The session of the login last signed in on this computer (opened without a password), or null (desktop 0.3.8+). */
  resumeSession?(userId?: string): Promise<Res<unknown>>;
  /** Signed out on purpose: the next opening asks for the password (desktop 0.3.8+). */
  signOut?(): Promise<Res<{ ok: boolean }>>;
  /** Whether the login in use has its own PIN (desktop 0.4.3+: one PIN per login). */
  hasSavedPin?(): Promise<Res<boolean>>;
  setPin?(a: { userId: string; pin: string }): Promise<Res<{ ok: boolean }>>;
  clearPin?(): Promise<Res<{ ok: boolean }>>;
  /** Opens the screen to switch to another login saved on this computer (desktop 0.4.3+). */
  switchAccount?(): Promise<Res<boolean>>;
  onStatus(cb: (s: DesktopStatus) => void): () => void;
}

export type DesktopBridge = Bridge;

export function desktopBridge(): Bridge | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { mavinDesktop?: Bridge }).mavinDesktop ?? null;
}
export const isDesktopApp = () => desktopBridge() !== null;

export async function desktopCall<T>(fn: (b: Bridge) => Promise<Res<T>>): Promise<T> {
  const b = desktopBridge();
  if (!b) throw new Error("Only in the MAVIN desktop app.");
  const r = await fn(b);
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

// ── Live status (connection, pending sync) ──

let current: DesktopStatus | null = null;
const listeners = new Set<() => void>();
let started = false;
function start() {
  const b = desktopBridge();
  if (!b || started) return;
  started = true;
  b.onStatus((s) => { current = s; listeners.forEach((l) => l()); });
  void b.status().then((r) => { if (r.ok) { current = r.value; listeners.forEach((l) => l()); } });
}

/** The desktop's current status (null in a browser). */
export function useDesktopStatus(): DesktopStatus | null {
  return React.useSyncExternalStore(
    (cb) => { start(); listeners.add(cb); return () => listeners.delete(cb); },
    () => current,
    () => null,
  );
}

/** Offline now (desktop app without a connection). In a browser: never. */
export function desktopOffline(): boolean {
  return isDesktopApp() && current?.online === false;
}

/** Thrown for a change that needs the internet while the desktop is offline. */
export class NeedsInternetError extends Error {
  constructor(what = "This") {
    super(`${what} needs an internet connection. Offline, sales (and distribution / electronics bills, bookings and payments) are saved on this computer.`);
    this.name = "NeedsInternetError";
  }
}
