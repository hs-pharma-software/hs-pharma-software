/**
 * Customer accounts and the PrintLey wallet.
 * Money enters only when platform staff confirm a transfer; rewards are capped
 * to once each. The whole wallet is off until the Super Admin switches it on.
 */
import { randomUUID } from "node:crypto";
import { requirePlatform } from "./auth.ts";
import type { Session } from "./auth.ts";
import type { Db, Q } from "./db.ts";
import { AppError, audit, bad, checkPassword, conflict, hashPassword, missing, newToken, rateLimit, sha256, shortCode, text, uuid, whole } from "./util.ts";

export const METHODS = ["jazzcash", "easypaisa", "bank"] as const;
export const SOCIAL = ["facebook", "instagram", "youtube", "tiktok", "whatsapp"] as const;
const MIN_TOPUP = 5_000; // Rs 50
const MAX_TOPUP = 1_000_000; // Rs 10,000
const MAX_PENDING = 3;
const SESSION_DAYS = 90;

export interface WalletSettings {
  enabled: boolean;
  accounts: Record<(typeof METHODS)[number], string>;
  inviteRewardPaisa: number;
  followRewardPaisa: number;
  social: Record<(typeof SOCIAL)[number], string>;
}

const DEFAULTS: WalletSettings = {
  enabled: false,
  accounts: { jazzcash: "", easypaisa: "", bank: "" },
  inviteRewardPaisa: 1000,
  followRewardPaisa: 1000,
  social: { facebook: "", instagram: "", youtube: "", tiktok: "", whatsapp: "" },
};

export async function walletSettings(q: Q): Promise<WalletSettings> {
  const [row] = await q.query("SELECT value FROM settings WHERE key='wallet'");
  return { ...DEFAULTS, ...(row?.value ?? {}) };
}

/** 03001234567, +92 300 1234567 and 923001234567 are one number. */
export function normalPhone(value: unknown) {
  const digits = text(value, "Mobile number", { max: 20 }).replace(/\D/g, "").replace(/^0092/, "0").replace(/^92/, "0");
  if (!/^03\d{9}$/.test(digits)) throw bad("Enter a mobile number like 0300 1234567.");
  return digits;
}

async function startSession(db: Db, customerId: string) {
  const token = newToken();
  await db.query("INSERT INTO customer_sessions (token_hash, customer_id, expires_at) VALUES ($1,$2, now() + make_interval(days => $3))", [sha256(token), customerId, SESSION_DAYS]);
  return { token };
}

export async function signUp(db: Db, input: any, ip: string) {
  await rateLimit(db, `csignup:${sha256(ip)}`, 5, 3600);
  const name = text(input?.name, "Your name", { max: 80 });
  const phone = normalPhone(input?.phone);
  const password = typeof input?.password === "string" ? input.password : "";
  if (password.length < 6 || password.length > 200) throw bad("Use a password of at least 6 characters.");
  const invite = text(input?.inviteCode, "Invite code", { max: 20, optional: true }).toUpperCase().replace(/^PL-?/, "");
  const hash = await hashPassword(password);
  const id = await db.tx(async (q) => {
    if ((await q.query("SELECT 1 FROM customers WHERE phone=$1", [phone])).length) throw conflict("This number already has an account. Sign in instead.", "phone_taken");
    let referrer: string | null = null;
    if (invite) {
      const [row] = await q.query("SELECT id FROM customers WHERE public_id=$1", [`PL-${invite}`]);
      if (!row) throw bad("That invite code isn't right. Check it or leave it empty.", "bad_invite");
      referrer = row.id;
    }
    const customerId = randomUUID();
    await q.query("INSERT INTO customers (id, public_id, phone, name, password_hash, referred_by) VALUES ($1,$2,$3,$4,$5,$6)", [customerId, `PL-${shortCode(6)}`, phone, name, hash, referrer]);
    return customerId;
  });
  return startSession(db, id);
}

export async function signIn(db: Db, input: any, ip: string) {
  const phone = normalPhone(input?.phone);
  await rateLimit(db, `clogin:${sha256(`${ip}|${phone}`)}`, 8, 900);
  const [c] = await db.query("SELECT id, password_hash, suspended_at FROM customers WHERE phone=$1", [phone]);
  const ok = await checkPassword(typeof input?.password === "string" ? input.password : "", c?.password_hash ?? `scrypt$00$${"0".repeat(128)}`);
  if (!c || !ok) throw new AppError(401, "bad_login", "Wrong number or password.");
  if (c.suspended_at) throw suspended();
  return startSession(db, c.id);
}

export const signOut = (db: Db, token: string) => db.query("DELETE FROM customer_sessions WHERE token_hash=$1", [sha256(token)]);

/** A customer changes their own password. Other phones are signed out. */
export async function changePassword(db: Db, token: string, input: any) {
  const c = await customerFor(db, token);
  await rateLimit(db, `cpass:${c.id}`, 8, 900);
  const next = typeof input?.password === "string" ? input.password : "";
  if (next.length < 6 || next.length > 200) throw bad("Use a password of at least 6 characters.");
  if (!(await checkPassword(typeof input?.current === "string" ? input.current : "", c.password_hash))) throw bad("Your current password isn't right.", "bad_password");
  await db.query("UPDATE customers SET password_hash=$2 WHERE id=$1", [c.id, await hashPassword(next)]);
  await db.query("DELETE FROM customer_sessions WHERE customer_id=$1 AND token_hash<>$2", [c.id, sha256(token)]);
}

/**
 * A customer deletes their own account, from the app or from the website. The name, number and
 * password go; the orders and wallet lines stay without them so the shops' money still adds up.
 * Files are already gone once printed. Refused while a print or a top-up is still in progress,
 * and while money is left unless the person says they accept losing it.
 */
export async function deleteAccount(db: Db, input: any, ip: string) {
  const phone = normalPhone(input?.phone);
  await rateLimit(db, `cdelete:${sha256(`${ip}|${phone}`)}`, 5, 900);
  const [c] = await db.query("SELECT id, password_hash FROM customers WHERE phone=$1 AND deleted_at IS NULL", [phone]);
  const ok = await checkPassword(typeof input?.password === "string" ? input.password : "", c?.password_hash ?? `scrypt$00$${"0".repeat(128)}`);
  if (!c || !ok) throw new AppError(401, "bad_login", "Wrong number or password.");
  await db.tx(async (q) => {
    await q.query("SELECT 1 FROM customers WHERE id=$1 FOR UPDATE", [c.id]);
    if ((await q.query("SELECT 1 FROM topups WHERE customer_id=$1 AND status='pending'", [c.id])).length) throw conflict("A top-up is still being checked. You can delete your account once it is decided.", "topup_pending");
    const busy = await q.query(
      `SELECT 1 FROM orders o WHERE o.customer_id=$1 AND o.pay_state IN ('unpaid','awaiting_cash','verifying','paid')
         AND EXISTS (SELECT 1 FROM print_jobs j WHERE j.order_id=o.id AND j.state NOT IN ('completed','cancelled','expired')) LIMIT 1`,
      [c.id],
    );
    if (busy.length) throw conflict("A print is still in progress. You can delete your account once it is done.", "order_open");
    const balance = await balanceOf(q, c.id);
    if (balance > 0 && input?.confirmBalance !== true) throw conflict(`Your wallet still has Rs ${(balance / 100).toLocaleString("en-PK")}. It is lost when the account is deleted. Confirm to delete anyway.`, "balance_left");
    await q.query("UPDATE customers SET name='Deleted account', phone=$2, password_hash='deleted', suspended_at=NULL, suspended_note=NULL, deleted_at=now() WHERE id=$1", [c.id, `deleted-${c.id}`]);
    await q.query("DELETE FROM customer_sessions WHERE customer_id=$1", [c.id]);
    await q.query("UPDATE topups SET reference='removed-' || id WHERE customer_id=$1 AND status<>'pending'", [c.id]);
  });
}

const suspended = () => new AppError(403, "suspended", "This account is suspended. Please contact PrintLey support.");

export async function customerFor(q: Q, token: string) {
  const [c] = token
    ? await q.query("SELECT c.* FROM customer_sessions s JOIN customers c ON c.id=s.customer_id WHERE s.token_hash=$1 AND s.expires_at > now()", [sha256(token)])
    : [];
  if (!c) throw new AppError(401, "signed_out", "Please sign in.");
  if (c.suspended_at) throw suspended();
  return c;
}

export async function balanceOf(q: Q, customerId: string) {
  const [{ total }] = await q.query("SELECT coalesce(sum(amount_paisa),0)::bigint AS total FROM wallet_entries WHERE customer_id=$1", [customerId]);
  return Number(total);
}

/** Writes an entry once; false if this exact one already exists. */
async function addEntry(q: Q, customerId: string, kind: "topup" | "invite" | "follow" | "print" | "refund", amountPaisa: number, ref: string) {
  const rows = await q.query(
    "INSERT INTO wallet_entries (id, customer_id, kind, amount_paisa, ref) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (customer_id, kind, ref) DO NOTHING RETURNING id",
    [randomUUID(), customerId, kind, amountPaisa, ref],
  );
  return rows.length > 0;
}

/** Takes the price of a print. Locks the customer so two orders can't spend the same rupees. */
export async function spend(q: Q, customerId: string, amountPaisa: number, orderId: string) {
  if (!(await walletSettings(q)).enabled) throw bad("The wallet isn't switched on yet.", "wallet_off");
  await q.query("SELECT 1 FROM customers WHERE id=$1 FOR UPDATE", [customerId]);
  if ((await balanceOf(q, customerId)) < amountPaisa) throw conflict("Your wallet doesn't have enough money for this print.", "low_balance");
  await addEntry(q, customerId, "print", -amountPaisa, orderId);
}

export const giveBack = (q: Q, customerId: string, amountPaisa: number, orderId: string) => addEntry(q, customerId, "refund", amountPaisa, orderId);

/** The inviter earns once the friend has really paid for a print worth at least the reward. */
export async function rewardInviter(q: Q, customerId: string, orderTotalPaisa: number) {
  const settings = await walletSettings(q);
  if (!settings.enabled || settings.inviteRewardPaisa <= 0 || orderTotalPaisa < settings.inviteRewardPaisa) return;
  const [c] = await q.query("SELECT referred_by FROM customers WHERE id=$1", [customerId]);
  if (c?.referred_by) await addEntry(q, c.referred_by, "invite", settings.inviteRewardPaisa, customerId);
}

export async function me(db: Db, token: string) {
  const c = await customerFor(db, token);
  const settings = await walletSettings(db);
  const claimed = new Set((await db.query<{ ref: string }>("SELECT ref FROM wallet_entries WHERE customer_id=$1 AND kind='follow'", [c.id])).map((r) => r.ref));
  const [invites] = await db.query(
    `SELECT (SELECT count(*)::int FROM customers WHERE referred_by=$1) AS joined,
            (SELECT count(*)::int FROM wallet_entries WHERE customer_id=$1 AND kind='invite') AS rewarded`,
    [c.id],
  );
  // A paying customer: a print paid for while signed in, or money really added to the wallet.
  // It unlocks the PDF tools in the app.
  const [{ paid }] = await db.query<{ paid: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM orders WHERE customer_id=$1 AND pay_state='paid')
         OR EXISTS (SELECT 1 FROM topups WHERE customer_id=$1 AND status='approved') AS paid`,
    [c.id],
  );
  const [{ premium }] = await db.query<{ premium: boolean }>("SELECT premium_at IS NOT NULL AS premium FROM customers WHERE id=$1", [c.id]);
  return {
    paid,
    // Premium customers get no PrintLey logo on the prints they make in the app.
    premium,
    userId: c.public_id,
    name: c.name,
    phone: c.phone,
    balancePaisa: await balanceOf(db, c.id),
    walletOn: settings.enabled,
    accounts: settings.enabled ? settings.accounts : null,
    invite: { code: c.public_id, rewardPaisa: settings.inviteRewardPaisa, joined: invites.joined, rewarded: invites.rewarded },
    follow: SOCIAL.filter((k) => settings.social[k]).map((k) => ({ key: k, url: settings.social[k], rewardPaisa: settings.followRewardPaisa, claimed: claimed.has(k) })),
  };
}

export async function history(db: Db, token: string) {
  const c = await customerFor(db, token);
  return {
    entries: await db.query("SELECT kind, amount_paisa, created_at FROM wallet_entries WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 50", [c.id]),
    topups: await db.query("SELECT method, amount_paisa, reference, status, created_at FROM topups WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 20", [c.id]),
  };
}

export async function requestTopUp(db: Db, token: string, input: any) {
  const c = await customerFor(db, token);
  const settings = await walletSettings(db);
  if (!settings.enabled) throw bad("The wallet isn't switched on yet.", "wallet_off");
  const method = input?.method;
  if (!METHODS.includes(method) || !settings.accounts[method as keyof WalletSettings["accounts"]]) throw bad("Choose one of the payment accounts shown.");
  const amount = whole(input.amountPaisa, "Amount in paisa", MIN_TOPUP, MAX_TOPUP);
  const reference = text(input.reference, "Transaction ID", { max: 60 });
  await db.tx(async (q) => {
    await q.query("SELECT 1 FROM customers WHERE id=$1 FOR UPDATE", [c.id]);
    const [{ n }] = await q.query<{ n: number }>("SELECT count(*)::int AS n FROM topups WHERE customer_id=$1 AND status='pending'", [c.id]);
    if (n >= MAX_PENDING) throw conflict("You already have top-ups waiting to be checked.");
    if ((await q.query("SELECT 1 FROM topups WHERE method=$1 AND lower(reference)=lower($2) AND status <> 'rejected'", [method, reference])).length) throw conflict("This transaction ID has already been used.", "reference_used");
    await q.query("INSERT INTO topups (id, customer_id, method, amount_paisa, reference) VALUES ($1,$2,$3,$4,$5)", [randomUUID(), c.id, method, amount, reference]);
  });
}

/**
 * Reward for following a PrintLey page. Following can't be checked from outside
 * those apps, so it is paid on the customer's word, once per page.
 */
export async function claimFollow(db: Db, token: string, page: string) {
  const c = await customerFor(db, token);
  const settings = await walletSettings(db);
  if (!settings.enabled || settings.followRewardPaisa <= 0) throw bad("The wallet isn't switched on yet.", "wallet_off");
  if (!SOCIAL.includes(page as any) || !settings.social[page as keyof WalletSettings["social"]]) throw missing("That page");
  if (!(await addEntry(db, c.id, "follow", settings.followRewardPaisa, page))) throw conflict("You've already had this reward.");
}

// Platform side -------------------------------------------------------------

/**
 * For a customer who forgot their password (there is no SMS yet): support checks
 * who is asking, then reads them this temporary one. It is shown only once.
 */
export async function resetPassword(db: Db, s: Session, input: any) {
  requirePlatform(s, "finance");
  const phone = normalPhone(input?.phone);
  const [c] = await db.query("SELECT id, name, public_id FROM customers WHERE phone=$1", [phone]);
  if (!c) throw bad("No customer has that number.", "no_customer");
  const password = shortCode(8);
  await db.query("UPDATE customers SET password_hash=$2 WHERE id=$1", [c.id, await hashPassword(password)]);
  await db.query("DELETE FROM customer_sessions WHERE customer_id=$1", [c.id]);
  await audit(db, null, s.userId, "customer.password_reset", c.id, { customer: c.public_id });
  return { name: c.name, userId: c.public_id, password };
}

export async function overview(db: Db, s: Session) {
  requirePlatform(s, "finance");
  const [{ total }] = await db.query("SELECT coalesce(sum(amount_paisa),0)::bigint AS total FROM wallet_entries");
  const [{ n }] = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM customers");
  return {
    settings: await walletSettings(db),
    customers: n,
    heldPaisa: Number(total),
    pending: await db.query(
      `SELECT t.id, t.method, t.amount_paisa, t.reference, t.created_at, c.name, c.phone, c.public_id
       FROM topups t JOIN customers c ON c.id=t.customer_id WHERE t.status='pending' ORDER BY t.created_at LIMIT 200`,
    ),
    owed: await db.query(
      `SELECT t.id AS tenant_id, t.name, x.owed::bigint AS owed_paisa FROM tenants t
       JOIN LATERAL (SELECT ${OWED} AS owed) x ON x.owed > 0 ORDER BY x.owed DESC`,
    ),
  };
}

/** What the platform owes tenant `t`: wallet prints, less wallet refunds, less what has been sent. */
const OWED = `
  coalesce((SELECT sum(o.total_paisa) FROM orders o JOIN branches b ON b.id=o.branch_id WHERE b.tenant_id=t.id AND o.pay_method='wallet' AND o.pay_state='paid'),0)
  - coalesce((SELECT sum(amount_paisa) FROM shop_settlements WHERE tenant_id=t.id),0)`;

export async function owedTo(q: Q, tenantId: string) {
  const [row] = await q.query(`SELECT (${OWED})::bigint AS owed FROM tenants t WHERE t.id=$1`, [tenantId]);
  return Number(row?.owed ?? 0);
}

export async function saveSettings(db: Db, s: Session, input: any) {
  requirePlatform(s);
  const current = await walletSettings(db);
  const strings = <K extends string>(keys: readonly K[], given: any, old: Record<K, string>, max: number) =>
    Object.fromEntries(keys.map((k) => [k, given?.[k] === undefined ? old[k] : text(given[k], k, { max, optional: true })])) as Record<K, string>;
  const next: WalletSettings = {
    enabled: typeof input.enabled === "boolean" ? input.enabled : current.enabled,
    accounts: strings(METHODS, input.accounts, current.accounts, 300),
    inviteRewardPaisa: input.inviteRewardPaisa === undefined ? current.inviteRewardPaisa : whole(input.inviteRewardPaisa, "Invite reward in paisa", 0, 100_000),
    followRewardPaisa: input.followRewardPaisa === undefined ? current.followRewardPaisa : whole(input.followRewardPaisa, "Follow reward in paisa", 0, 100_000),
    social: strings(SOCIAL, input.social, current.social, 300),
  };
  for (const url of Object.values(next.social)) if (url && !/^https:\/\/[^\s]+$/.test(url)) throw bad("Social page links must start with https://");
  if (next.enabled && !Object.values(next.accounts).some(Boolean)) throw bad("Add at least one account customers can send money to.");
  await db.query("INSERT INTO settings (key, value) VALUES ('wallet', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value=excluded.value", [JSON.stringify(next)]);
  await audit(db, null, s.userId, "wallet.settings", "wallet", { enabled: next.enabled });
}

export async function decideTopUp(db: Db, s: Session, topUpId: string, approve: boolean) {
  requirePlatform(s, "finance");
  await db.tx(async (q) => {
    const [t] = await q.query("UPDATE topups SET status=$2, decided_by=$3, decided_at=now() WHERE id=$1 AND status='pending' RETURNING *", [uuid(topUpId, "Top-up"), approve ? "approved" : "rejected", s.userId]);
    if (!t) throw conflict("This top-up has already been decided.");
    if (approve) await addEntry(q, t.customer_id, "topup", t.amount_paisa, t.id);
    await audit(q, null, s.userId, approve ? "wallet.topup_approved" : "wallet.topup_rejected", t.id, { amountPaisa: t.amount_paisa });
  });
}

export async function settleShop(db: Db, s: Session, input: any) {
  requirePlatform(s, "finance");
  const tenantId = uuid(input?.tenantId, "Shop");
  const amount = whole(input.amountPaisa, "Amount in paisa", 1, 1_000_000_000);
  const reference = text(input.reference, "Payment reference", { max: 100 });
  await db.tx(async (q) => {
    await q.query("SELECT 1 FROM tenants WHERE id=$1 FOR UPDATE", [tenantId]);
    if (amount > (await owedTo(q, tenantId))) throw conflict("That is more than this shop is owed.");
    await q.query("INSERT INTO shop_settlements (id, tenant_id, amount_paisa, reference, created_by) VALUES ($1,$2,$3,$4,$5)", [randomUUID(), tenantId, amount, reference, s.userId]);
    await audit(q, tenantId, s.userId, "wallet.shop_paid", tenantId, { amountPaisa: amount, reference });
  });
}
