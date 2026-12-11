import { createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import type { Q } from "./db.ts";

export class AppError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const bad = (message: string, code = "invalid") => new AppError(400, code, message);
export const denied = (message = "You don't have permission to do this.") => new AppError(403, "forbidden", message);
export const missing = (what = "That") => new AppError(404, "not_found", `${what} was not found.`);
export const conflict = (message: string, code = "conflict") => new AppError(409, code, message);

export const newToken = () => randomBytes(32).toString("base64url");
export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Letters and digits that can't be mistaken for each other when read aloud. */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const shortCode = (length: number) => Array.from({ length }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");

const scryptAsync = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 64, (e, key) => (e ? reject(e) : resolve(key))));

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${(await scryptAsync(password, salt)).toString("hex")}`;
}

export async function checkPassword(password: string, stored: string) {
  const [, salt, hash] = stored.split("$");
  if (!salt || !hash) return false;
  return timingSafeEqual(await scryptAsync(password, Buffer.from(salt, "hex")), Buffer.from(hash, "hex"));
}

export function text(value: unknown, label: string, { max = 200, optional = false } = {}): string {
  const out = typeof value === "string" ? value.trim() : "";
  if (!out && !optional) throw bad(`${label} is required.`);
  if (out.length > max) throw bad(`${label} is too long.`);
  return out;
}

export function whole(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) throw bad(`${label} must be a whole number from ${min} to ${max}.`);
  return value;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuid(value: unknown, label = "Id"): string {
  if (typeof value !== "string" || !UUID.test(value)) throw bad(`${label} is not valid.`);
  return value;
}

export async function audit(q: Q, tenantId: string | null, actor: string, action: string, target = "", detail: Record<string, unknown> = {}) {
  await q.query("INSERT INTO audit_events (tenant_id, actor, action, target, detail) VALUES ($1,$2,$3,$4,$5::jsonb)", [tenantId, actor, action, target, JSON.stringify(detail)]);
}

/** Counts attempts per key in a window; kept in the database so every server instance agrees. */
export async function rateLimit(q: Q, key: string, max: number, windowSeconds: number) {
  const [row] = await q.query<{ count: number }>(
    `INSERT INTO rate_limits (key, count, reset_at) VALUES ($1, 1, now() + make_interval(secs => $2))
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.reset_at < now() THEN 1 ELSE rate_limits.count + 1 END,
       reset_at = CASE WHEN rate_limits.reset_at < now() THEN excluded.reset_at ELSE rate_limits.reset_at END
     RETURNING count`,
    [key, windowSeconds],
  );
  if (row.count > max) throw new AppError(429, "slow_down", "Too many attempts. Please wait a few minutes.");
}
