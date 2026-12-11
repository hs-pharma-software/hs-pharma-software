import { randomInt, randomUUID } from "node:crypto";
import { mailer, resetCodeMail } from "./mail.ts";
import type { Db, Q } from "./db.ts";
import { AppError, audit, bad, checkPassword, conflict, denied, hashPassword, newToken, rateLimit, sha256, shortCode, text, whole } from "./util.ts";

export type ShopRole = "owner" | "manager" | "counter";
export type Permission = "queue" | "money" | "manage" | "owner";

const ROLE_PERMISSIONS: Record<ShopRole, Permission[]> = {
  owner: ["queue", "money", "manage", "owner"],
  manager: ["queue", "money", "manage"],
  counter: ["queue"],
};

export interface Session {
  userId: string;
  name: string;
  email: string;
  platformRole: "admin" | "operations" | "finance" | "support" | null;
  tenantId: string | null;
  role: ShopRole | null;
  /** Set when the login is tied to one branch. */
  branchId: string | null;
  /** Signed in with a one-time password: nothing else works until they set their own. */
  mustChangePassword: boolean;
}

export const SESSION_HOURS = 12;

export function checkNewPassword(password: unknown): string {
  if (typeof password !== "string" || password.length < 8) throw bad("Use a password of at least 8 characters.");
  if (password.length > 200) throw bad("That password is too long.");
  return password;
}

export function checkEmail(value: unknown): string {
  const email = text(value, "Email").toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad("Enter a valid email address.");
  return email;
}

/** What is typed to sign in: an email address, or a username the platform gave out. */
export function checkLogin(value: unknown): string {
  const login = text(value, "Email or username").toLowerCase();
  if (login.includes("@")) return checkEmail(login);
  if (!/^[a-z0-9._-]{3,40}$/.test(login)) throw bad("Enter your email address or username.");
  return login;
}

const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "shop";

/** A new shop: tenant, first branch, owner login, and an unpaid first subscription. */
export async function registerShop(db: Db, input: Record<string, unknown>, ip: string) {
  await rateLimit(db, `signup:${sha256(ip)}`, 5, 3600);
  const shopName = text(input.shopName, "Shop name", { max: 100 });
  const ownerName = text(input.ownerName, "Owner name", { max: 100 });
  const email = checkEmail(input.email);
  const password = checkNewPassword(input.password);
  const phone = text(input.phone, "Mobile / WhatsApp number", { max: 20 });
  if (!/^\+?[0-9 -]{10,16}$/.test(phone)) throw bad("Enter a valid mobile number.");
  const city = text(input.city, "City", { max: 60 });
  const province = text(input.province, "Province", { max: 60, optional: true });
  const address = text(input.address, "Address", { max: 300 });
  const planId = text(input.planId, "Plan", { max: 40 });
  const cycle = input.billingCycle === "yearly" ? "yearly" : "monthly";
  whole(input.printers ?? 1, "Number of printers", 1, 100);
  const referral = text(input.referralCode, "Referral code", { max: 40, optional: true });
  const hash = await hashPassword(password);

  return db.tx(async (q) => {
    const [plan] = await q.query("SELECT * FROM plans WHERE id=$1 AND active", [planId]);
    if (!plan) throw bad("Choose a plan from the list.");
    if ((await q.query("SELECT 1 FROM users WHERE email=$1", [email])).length) throw conflict("An account with this email already exists.", "email_taken");
    const tenantId = randomUUID(), branchId = randomUUID(), userId = randomUUID(), subId = randomUUID();
    let slug = slugOf(shopName);
    if ((await q.query("SELECT 1 FROM branches WHERE slug=$1", [slug])).length) slug = `${slug}-${shortCode(4).toLowerCase()}`;
    await q.query("INSERT INTO tenants (id, name, plan_id, billing_cycle, referral_code) VALUES ($1,$2,$3,$4,$5)", [tenantId, shopName, planId, cycle, referral || null]);
    await q.query("INSERT INTO branches (id, tenant_id, slug, name, city, province, address, phone) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [branchId, tenantId, slug, shopName, city, province, address, phone]);
    await q.query("INSERT INTO users (id, email, phone, name, password_hash) VALUES ($1,$2,$3,$4,$5)", [userId, email, phone, ownerName, hash]);
    await q.query("INSERT INTO memberships (user_id, tenant_id, role) VALUES ($1,$2,'owner')", [userId, tenantId]);
    await q.query("INSERT INTO subscriptions (id, tenant_id, plan_id, status) VALUES ($1,$2,$3,'pending_payment')", [subId, tenantId, planId]);
    const amount = cycle === "yearly" ? plan.yearly_paisa : plan.monthly_paisa;
    await createInvoice(q, tenantId, subId, amount);
    await audit(q, tenantId, userId, "shop.registered", tenantId, { plan: planId, cycle });
    return { tenantId, branchId, userId, slug };
  });
}

export async function createInvoice(q: Q, tenantId: string, subscriptionId: string, amountPaisa: number) {
  const [{ n }] = await q.query<{ n: number }>("SELECT nextval('subscription_invoice_no')::int AS n");
  const id = randomUUID();
  await q.query("INSERT INTO subscription_invoices (id, number, tenant_id, subscription_id, amount_paisa) VALUES ($1,$2,$3,$4,$5)", [
    id, `PRN-${new Date().getFullYear()}-${String(n).padStart(5, "0")}`, tenantId, subscriptionId, amountPaisa,
  ]);
  return id;
}

export async function login(db: Db, input: Record<string, unknown>, ip: string) {
  const email = checkLogin(input.email);
  const password = typeof input.password === "string" ? input.password : "";
  await rateLimit(db, `login:${sha256(`${ip}|${email}`)}`, 8, 900);
  const [user] = await db.query("SELECT * FROM users WHERE email=$1 AND active", [email]);
  // Hash even when there is no such account, so the two cases take the same time.
  const ok = await checkPassword(password, user?.password_hash ?? `scrypt$00$${"0".repeat(128)}`);
  if (!user || !ok) throw new AppError(401, "bad_login", "Wrong email, username or password.");
  const token = newToken();
  await db.query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2, now() + make_interval(hours => $3))", [sha256(token), user.id, SESSION_HOURS]);
  return { token };
}

export const logout = (db: Db, token: string) => db.query("DELETE FROM sessions WHERE token_hash=$1", [sha256(token)]);

export async function sessionFor(db: Db, token: string): Promise<Session> {
  const [row] = token
    ? await db.query(
        `SELECT u.id, u.name, u.email, u.platform_role, u.must_change_password, m.tenant_id, m.role, m.branch_id
         FROM sessions s JOIN users u ON u.id = s.user_id AND u.active
         LEFT JOIN memberships m ON m.user_id = u.id AND m.active
         WHERE s.token_hash=$1 AND s.expires_at > now() LIMIT 1`,
        [sha256(token)],
      )
    : [];
  if (!row) throw new AppError(401, "signed_out", "Please sign in.");
  return { userId: row.id, name: row.name, email: row.email, platformRole: row.platform_role, tenantId: row.tenant_id, role: row.role, branchId: row.branch_id, mustChangePassword: row.must_change_password };
}

/** Sets a password of one's own. Other places signed in with the old one are signed out. */
export async function changePassword(db: Db, s: Session, token: string, input: Record<string, unknown>) {
  await rateLimit(db, `password:${s.userId}`, 8, 900);
  const next = checkNewPassword(input.password);
  const current = typeof input.current === "string" ? input.current : "";
  const [user] = await db.query("SELECT password_hash FROM users WHERE id=$1", [s.userId]);
  if (!(await checkPassword(current, user.password_hash))) throw bad("Your current password isn't right.", "bad_password");
  if (next === current) throw bad("Choose a password different from the one you were given.", "same_password");
  await db.query("UPDATE users SET password_hash=$2, must_change_password=false WHERE id=$1", [s.userId, await hashPassword(next)]);
  await db.query("DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2", [s.userId, sha256(token)]);
  await audit(db, s.tenantId, s.userId, "user.password_changed", s.userId);
}

export const can = (s: Session, permission: Permission) => !!s.role && ROLE_PERMISSIONS[s.role].includes(permission);

export function requireShop(s: Session, permission: Permission): { tenantId: string; session: Session } {
  if (!s.tenantId || !can(s, permission)) throw denied();
  return { tenantId: s.tenantId, session: s };
}

export function requirePlatform(s: Session, ...roles: NonNullable<Session["platformRole"]>[]) {
  if (!s.platformRole || (s.platformRole !== "admin" && !roles.includes(s.platformRole))) throw denied();
  return s;
}

/** The branch a request may act on: always one of the caller's own tenant. */
export async function ownBranch(q: Q, s: Session, branchId?: string | null) {
  const wanted = s.branchId ?? branchId ?? null;
  if (s.branchId && branchId && branchId !== s.branchId) throw denied();
  const [branch] = await q.query("SELECT * FROM branches WHERE tenant_id=$1 AND ($2::uuid IS NULL OR id=$2::uuid) ORDER BY created_at LIMIT 1", [s.tenantId, wanted]);
  if (!branch) throw denied();
  return branch;
}

/** Creates the first platform administrator from the command line or environment. */
export async function ensureAdmin(db: Db, email: string, password: string) {
  const [existing] = await db.query("SELECT 1 FROM users WHERE platform_role='admin' LIMIT 1");
  if (existing) return false;
  await db.query("INSERT INTO users (id, email, name, password_hash, platform_role) VALUES ($1,$2,'Platform admin',$3,'admin')", [randomUUID(), checkEmail(email), await hashPassword(checkNewPassword(password))]);
  return true;
}

const RESET_MINUTES = 10;
const RESET_TRIES = 5;

/** Step 1 of "forgot password": emails a six-digit code to the login's email address.
 * The answer is the same whether or not the login exists, so it can't be used to look accounts up. */
export async function requestReset(db: Db, input: Record<string, unknown>, ip: string) {
  const login = checkLogin(input.email);
  await rateLimit(db, `forgot-ip:${sha256(ip)}`, 10, 3600);
  await rateLimit(db, `forgot:${sha256(login)}`, 4, 3600);
  const send = mailer();
  if (!send) throw new AppError(503, "mail_off", "Password reset by email isn't set up yet. Ask PrintLey support to reset your password.");
  const requestId = randomUUID();
  // A username without an email address has nowhere to send a code; its owner or PrintLey resets it.
  const [user] = login.includes("@") ? await db.query("SELECT id, email FROM users WHERE email=$1 AND active", [login]) : [];
  if (user) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await db.tx(async (q) => {
      await q.query("DELETE FROM password_resets WHERE user_id=$1", [user.id]);
      await q.query("INSERT INTO password_resets (id, user_id, code_hash, expires_at) VALUES ($1,$2,$3, now() + make_interval(mins => $4))", [requestId, user.id, sha256(`${requestId}:${code}`), RESET_MINUTES]);
    });
    try {
      await send(resetCodeMail(user.email, code, RESET_MINUTES));
    } catch {
      await db.query("DELETE FROM password_resets WHERE id=$1", [requestId]);
      throw new AppError(503, "mail_failed", "We couldn't send the email. Try again in a few minutes.");
    }
  }
  return { requestId, minutes: RESET_MINUTES };
}

/** Step 2: the code and a new password. Every other sign-in of the login is ended. */
export async function completeReset(db: Db, input: Record<string, unknown>, ip: string) {
  await rateLimit(db, `forgot-code:${sha256(ip)}`, 20, 3600);
  const requestId = typeof input.requestId === "string" ? input.requestId : "";
  const code = typeof input.code === "string" ? input.code.replace(/\s/g, "") : "";
  const password = checkNewPassword(input.password);
  const wrong = () => new AppError(400, "bad_code", "That code isn't right, or it has expired. Ask for a new one.");
  if (!/^[0-9a-f-]{36}$/.test(requestId) || !/^\d{6}$/.test(code)) throw wrong();
  // Every try is counted first, so guessing the six digits is capped at a few tries per code.
  const [r] = await db.query("UPDATE password_resets SET attempts=attempts+1 WHERE id=$1 AND used_at IS NULL AND expires_at > now() RETURNING *", [requestId]);
  if (!r || r.attempts > RESET_TRIES || r.code_hash !== sha256(`${requestId}:${code}`)) throw wrong();
  const hash = await hashPassword(password);
  await db.tx(async (q) => {
    if (!(await q.query("UPDATE password_resets SET used_at=now() WHERE id=$1 AND used_at IS NULL RETURNING id", [requestId])).length) throw wrong();
    await q.query("UPDATE users SET password_hash=$2, must_change_password=false WHERE id=$1", [r.user_id, hash]);
    await q.query("DELETE FROM sessions WHERE user_id=$1", [r.user_id]);
    await audit(q, null, r.user_id, "user.password_forgot_reset", r.user_id);
  });
}
