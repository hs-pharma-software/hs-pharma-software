/**
 * JazzCash, Easypaisa and 1Bill settings.
 *
 * The Super Admin stores each merchant's credentials here. A gateway can be
 * switched live only once its connection has been written from the provider's
 * own integration document: until then `connected` is false and customers never
 * see it. Nothing here guesses at an endpoint or a signature.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { requirePlatform } from "./auth.ts";
import type { Session } from "./auth.ts";
import { isProduction } from "./config.ts";
import type { Db, Q } from "./db.ts";
import { audit, bad, conflict, missing, text } from "./util.ts";

export const GATEWAYS = {
  jazzcash: { name: "JazzCash", connected: false },
  easypaisa: { name: "Easypaisa", connected: false },
  onebill: { name: "1Bill", connected: false },
} as const;
export type GatewayKey = keyof typeof GATEWAYS;

const FIELDS = ["merchantId", "username", "password", "secretKey"] as const;
const SECRET = new Set(["password", "secretKey"]);

function encryptionKey() {
  let material = process.env.PRINTLY_SECRET_KEY;
  if (!material) {
    if (isProduction() && !process.env.PRINTLY_DATA_KEY_FILE) throw conflict("Set PRINTLY_SECRET_KEY on the server before saving payment credentials.");
    const file = process.env.PRINTLY_DATA_KEY_FILE || join(process.cwd(), "data", "secret.key");
    if (!existsSync(file)) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600 });
    }
    material = readFileSync(file, "utf8");
  }
  return createHash("sha256").update(material).digest();
}

export function seal(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function open(sealed: string) {
  const raw = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
}

async function stored(q: Q): Promise<Record<string, any>> {
  const [row] = await q.query("SELECT value FROM settings WHERE key='gateways'");
  return row?.value ?? {};
}

/** What customers may pay with online: switched live, and really connected. */
export async function liveGateways(q: Q) {
  const saved = await stored(q);
  return (Object.keys(GATEWAYS) as GatewayKey[]).filter((k) => GATEWAYS[k].connected && saved[k]?.live).map((k) => ({ key: k, name: GATEWAYS[k].name }));
}

/** For the Super Admin. Secrets are never sent back: only whether one is saved. */
export async function list(db: Db, s: Session) {
  requirePlatform(s);
  const saved = await stored(db);
  return (Object.keys(GATEWAYS) as GatewayKey[]).map((key) => ({
    key,
    name: GATEWAYS[key].name,
    connected: GATEWAYS[key].connected,
    live: !!saved[key]?.live,
    merchantId: saved[key]?.merchantId ?? "",
    username: saved[key]?.username ?? "",
    hasPassword: !!saved[key]?.password,
    hasSecretKey: !!saved[key]?.secretKey,
  }));
}

export async function save(db: Db, s: Session, key: string, input: any) {
  requirePlatform(s);
  if (!(key in GATEWAYS)) throw missing("That gateway");
  const gateway = GATEWAYS[key as GatewayKey];
  const all = await stored(db);
  const next = { ...all[key] };
  for (const field of FIELDS) {
    if (input?.[field] === undefined) continue;
    const value = text(input[field], field, { max: 500, optional: true });
    // An empty secret box means "keep the one you have".
    if (SECRET.has(field)) {
      if (value) next[field] = seal(value);
    } else next[field] = value;
  }
  if (typeof input?.live === "boolean") {
    if (input.live && !gateway.connected) throw bad(`${gateway.name} can't go live yet: its connection still has to be built from ${gateway.name}'s merchant integration document.`, "not_connected");
    if (input.live && (!next.merchantId || !next.secretKey)) throw bad("Enter the merchant ID and secret key first.");
    next.live = input.live;
  }
  await db.query("INSERT INTO settings (key, value) VALUES ('gateways', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value=excluded.value", [JSON.stringify({ ...all, [key]: next })]);
  await audit(db, null, s.userId, "gateway.saved", key, { live: !!next.live });
}
