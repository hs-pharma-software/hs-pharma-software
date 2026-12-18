/** What a shop manages, and the gates that decide whether its kiosk is open. */
import { shopCodeOf, standing } from "./campaigns.ts";
import { randomUUID } from "node:crypto";
import { checkEmail, checkNewPassword, ownBranch, requireShop } from "./auth.ts";
import type { Session } from "./auth.ts";
import { PHOTO_SIZES } from "../layout.ts";
import { limits } from "./config.ts";
import type { Db, Q } from "./db.ts";
import { liveGateways } from "./gateways.ts";
import { PAPER_SIZES, PHOTO_COUNTS, supports } from "./pricing.ts";
import type { Capabilities, ExtraPrices, PrintOptions, Rate } from "./pricing.ts";
import { owedTo, walletSettings } from "./wallet.ts";
import { audit, bad, conflict, hashPassword, missing, sha256, shortCode, text, uuid, whole } from "./util.ts";

export async function onlinePrinters(q: Q, branchId: string) {
  return q.query<{ id: string; label: string; capabilities: Capabilities; health: string }>(
    `SELECT p.id, p.label, p.capabilities, p.health FROM printers p JOIN agents a ON a.id = p.agent_id
     WHERE p.branch_id=$1 AND p.enabled AND p.health IN ('ready','unknown') AND a.revoked_at IS NULL
       AND a.last_seen_at > now() - make_interval(secs => $2)`,
    [branchId, limits.agentOfflineSeconds],
  );
}

/** Which ready-made printer setting a job needs; null means ordinary printing. */
export const presetKey = (o: Pick<PrintOptions, "media" | "quality">) => {
  const key = `${o.media ?? "plain"}_${o.quality ?? "normal"}`;
  return key === "plain_normal" ? null : key;
};
export const PRESET_KEYS = ["plain_high", "photo_normal", "photo_high"];

/** What the shop computer can set up by itself, across the printers that are online. */
async function autoChoices(q: Q, branchId: string) {
  const all = (await onlineAll(q, branchId)).map((p) => normalise(p.capabilities)).filter((c) => c.auto);
  return { auto: all.length > 0, photo: all.some((c) => c.photo), sizes: PHOTO_SIZES.map((s) => s.id).filter((id) => all.some((c) => c.sizes!.includes(id))) };
}

/** Every printer of the branch that is online, switched on for ordinary prints or not. */
const onlineAll = (q: Q, branchId: string) =>
  q.query<{ id: string; capabilities: Capabilities }>(
    `SELECT p.id, p.capabilities FROM printers p JOIN agents a ON a.id = p.agent_id
     WHERE p.branch_id=$1 AND p.health IN ('ready','unknown') AND a.revoked_at IS NULL AND a.last_seen_at > now() - make_interval(secs => $2)`,
    [branchId, limits.agentOfflineSeconds],
  );

/** The shop's ready-made settings whose printer is online right now. They needn't be switched on for ordinary prints. */
export async function onlinePresets(q: Q, branchId: string) {
  const [b] = await q.query<{ presets: Record<string, string> }>("SELECT presets FROM branches WHERE id=$1", [branchId]);
  const online = await onlineAll(q, branchId);
  const found: Record<string, { capabilities: Capabilities }> = {};
  for (const key of PRESET_KEYS) {
    const printer = online.find((p) => p.id === b?.presets?.[key]);
    if (printer) found[key] = printer;
  }
  return found;
}

/** A printer the shop computer can set up for this paper type and quality by itself. */
export const canSetUp = (c: Partial<Capabilities>, o: Pick<PrintOptions, "media">) => !!c.auto && (o.media !== "photo" || !!c.photo);

export function canPrint(printers: { capabilities: Capabilities }[], options: PrintOptions, presets: Record<string, { capabilities: Capabilities }> = {}) {
  const key = presetKey(options);
  const able = !key ? printers : presets[key] ? [presets[key]] : printers.filter((p) => canSetUp(p.capabilities, options));
  return able.some((p) => supports(normalise(p.capabilities), options));
}

const normalise = (c: Partial<Capabilities>): Capabilities => ({ colour: !!c.colour, duplex: !!c.duplex, paper: Array.isArray(c.paper) ? c.paper : [], auto: !!c.auto, photo: !!c.photo, sizes: Array.isArray(c.sizes) ? c.sizes : [] });

export const rates = (q: Q, branchId: string) => q.query<Rate>("SELECT paper, colour, duplex, media, per_page_paisa FROM rate_cards WHERE branch_id=$1 ORDER BY media DESC, paper, colour, duplex", [branchId]);

export const extraPrices = async (q: Q, branchId: string): Promise<ExtraPrices> => (await q.query<{ extra_prices: ExtraPrices }>("SELECT extra_prices FROM branches WHERE id=$1", [branchId]))[0]?.extra_prices ?? {};

/** Keeps only the figures we know, each a sensible amount; an empty box means "not offered". */
function readExtraPrices(raw: any): ExtraPrices {
  const money = (v: unknown, label: string, min = 1) => (v === undefined || v === null || v === "" ? undefined : whole(v, label, min, 10_000_000));
  const clean = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
  const photos = (m: any) => clean(Object.fromEntries(PHOTO_COUNTS.map((n) => [String(n), money(m?.[n], `${n} photos`)]))) as Record<string, number>;
  return {
    high: clean({ plain: money(raw?.high?.plain, "High quality extra", 0), photo: money(raw?.high?.photo, "High quality extra", 0) }),
    cnic: clean({
      bw: money(raw?.cnic?.bw, "CNIC copy price"), bwBulk: money(raw?.cnic?.bwBulk, "CNIC copy price"),
      colour: money(raw?.cnic?.colour, "CNIC copy price"), colourBulk: money(raw?.cnic?.colourBulk, "CNIC copy price"),
    }),
    photos: { plain: photos(raw?.photos?.plain), photo: photos(raw?.photos?.photo) },
    photoSizes: clean(Object.fromEntries(PHOTO_SIZES.map((s) => [s.id, money(raw?.photoSizes?.[s.id], `${s.label} photo`)]))) as Record<string, number>,
  };
}

/** "09:00" → "21:00", in Pakistan time. */
export function withinHours(hours: { open: string; close: string; closedDays?: number[] } | null, now = new Date()) {
  if (!hours) return true;
  const local = new Date(now.getTime() + 5 * 3600_000);
  if (hours.closedDays?.includes(local.getUTCDay())) return false;
  const time = local.toISOString().slice(11, 16);
  return hours.open <= hours.close ? time >= hours.open && time < hours.close : time >= hours.open || time < hours.close;
}

export async function kioskState(q: Q, branchId: string) {
  const [b] = await q.query(
    `SELECT b.*, t.approval,
       EXISTS (SELECT 1 FROM subscriptions s WHERE s.tenant_id=b.tenant_id AND s.status IN ('active','grace') AND (s.ends_at IS NULL OR s.ends_at > now())) AS subscribed
     FROM branches b JOIN tenants t ON t.id = b.tenant_id WHERE b.id=$1`,
    [branchId],
  );
  if (!b) throw missing("This shop");
  const printers = await onlinePrinters(q, branchId);
  const checks = [
    { key: "approved", label: "Shop approved", ok: b.approval === "approved" },
    { key: "subscription", label: "Subscription paid", ok: !!b.subscribed },
    { key: "rates", label: "Prices set", ok: (await rates(q, branchId)).length > 0 },
    { key: "payment", label: "A way to be paid", ok: b.accept_cash || !!b.transfer_details || (await qrKinds(q, branchId)).length > 0 },
    { key: "printer", label: "Printer switched on and online", ok: printers.length > 0 },
  ];
  const failed = checks.find((c) => !c.ok);
  let reason = "";
  if (failed) reason = failed.key === "printer" ? "The shop's printer is offline right now. Please ask at the counter." : "This shop isn't taking online prints yet.";
  else if (b.paused) reason = "The shop has paused online printing for the moment.";
  else if (!withinHours(b.opening_hours)) reason = "The shop is closed right now.";
  return { open: !reason, reason, checks };
}

/** "Find shops": approved, paid-up shops that have prices and haven't opted out. */
export async function listShops(db: Db, city: string) {
  const rows = await db.query(
    `SELECT b.id, b.slug, b.name, b.city, b.address FROM branches b JOIN tenants t ON t.id = b.tenant_id
     WHERE b.listed AND t.approval = 'approved' AND ($1 = '' OR strpos(lower(b.city), $1) = 1)
     ORDER BY b.city, b.name LIMIT 50`,
    [city.trim().toLowerCase().slice(0, 60)],
  );
  const found = [];
  for (const { id, ...shop } of rows) {
    const state = await kioskState(db, id);
    if (state.checks.some((c) => !c.ok && (c.key === "subscription" || c.key === "rates"))) continue;
    const prices = (await rates(db, id)).map((r) => Number(r.per_page_paisa));
    found.push({ ...shop, open: state.open, fromPaisa: Math.min(...prices) });
  }
  return found;
}

export async function publicShop(db: Db, slug: string) {
  const [b] = await db.query("SELECT * FROM branches WHERE slug=$1", [slug]);
  if (!b) throw missing("This shop");
  const state = await kioskState(db, b.id);
  const printers = await onlinePrinters(db, b.id);
  const caps = printers.map((p) => normalise(p.capabilities));
  const qr = await qrKinds(db, b.id);
  const card = await rates(db, b.id);
  const extra = await extraPrices(db, b.id);
  const presets = await onlinePresets(db, b.id);
  // Photo paper is offered when a printer can do it (one the shop set up for it, or one
  // the shop computer can set up itself) and there is a price for it.
  const own = presets.photo_normal ? [normalise(presets.photo_normal.capabilities)] : caps.filter((c) => canSetUp(c, { media: "photo" }));
  const priced = card.some((r) => r.media === "photo") || Object.keys(extra.photos?.photo ?? {}).length > 0;
  const photoCaps = priced && own.length ? { colour: own.some((c) => c.colour), duplex: own.some((c) => c.duplex), paper: own.flatMap((c) => c.paper) } : null;
  return {
    name: b.name,
    slug: b.slug,
    city: b.city,
    address: b.address,
    open: state.open,
    reason: state.reason,
    rates: card,
    extraPrices: extra,
    services: {
      colour: caps.some((c) => c.colour),
      duplex: caps.some((c) => c.duplex),
      paper: PAPER_SIZES.filter((s) => caps.some((c) => c.paper.includes(s))),
      photoPaper: photoCaps ? { colour: photoCaps.colour, duplex: photoCaps.duplex, paper: PAPER_SIZES.filter((s) => photoCaps.paper.includes(s)) } : null,
      highQuality: {
        plain: (!!presets.plain_high || caps.some((c) => c.auto)) && extra.high?.plain !== undefined,
        photo: !!photoCaps && (!!presets.photo_high || caps.some((c) => canSetUp(c, { media: "photo" }))) && extra.high?.photo !== undefined,
      },
    },
    payments: { cash: b.accept_cash, transfer: !!b.transfer_details || qr.length > 0, qr, wallet: (await walletSettings(db)).enabled, online: await liveGateways(db) },
  };
}

export async function saveRates(db: Db, s: Session, input: any) {
  requireShop(s, "manage");
  const branch = await ownBranch(db, s, input.branchId);
  if (!Array.isArray(input.rates) || input.rates.length > 80) throw bad("Send the full rate card.");
  const rows = input.rates.map((r: any) => {
    if (!PAPER_SIZES.includes(r.paper)) throw bad("Unknown paper size.");
    return [randomUUID(), branch.id, r.paper, !!r.colour, !!r.duplex, whole(r.perPagePaisa, "Price per page", 1, 1_000_000), r.media === "photo" ? "photo" : "plain"];
  });
  // Older screens send the rate card alone: the other prices stay as they are.
  const extra = input.extra === undefined ? null : readExtraPrices(input.extra);
  await db.tx(async (q) => {
    await q.query("DELETE FROM rate_cards WHERE branch_id=$1", [branch.id]);
    for (const row of rows) await q.query("INSERT INTO rate_cards (id, branch_id, paper, colour, duplex, per_page_paisa, media) VALUES ($1,$2,$3,$4,$5,$6,$7)", row);
    if (extra) await q.query("UPDATE branches SET extra_prices=$2::jsonb WHERE id=$1", [branch.id, JSON.stringify(extra)]);
    await audit(q, s.tenantId, s.userId, "rates.saved", branch.id, { count: rows.length });
  });
}

export async function saveBranch(db: Db, s: Session, input: any) {
  requireShop(s, "manage");
  const b = await ownBranch(db, s, input.branchId);
  let hours = b.opening_hours;
  if (input.openingHours !== undefined) {
    const h = input.openingHours;
    const time = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (h && (!time.test(h.open) || !time.test(h.close))) throw bad("Write opening hours like 09:00.");
    hours = h ? { open: h.open, close: h.close, closedDays: (h.closedDays ?? []).filter((d: unknown) => Number.isInteger(d)) } : null;
  }
  // Where customers send money is the owner's alone.
  if (input.transferDetails !== undefined && input.transferDetails !== b.transfer_details) requireShop(s, "owner");
  const paused = typeof input.paused === "boolean" ? input.paused : b.paused;
  const cash = typeof input.acceptCash === "boolean" ? input.acceptCash : b.accept_cash;
  const transfer = input.transferDetails === undefined ? b.transfer_details : text(input.transferDetails, "Account details", { max: 500, optional: true });
  const listed = typeof input.listed === "boolean" ? input.listed : b.listed;
  await db.query("UPDATE branches SET paused=$2, accept_cash=$3, transfer_details=$4, opening_hours=$5::jsonb, listed=$6 WHERE id=$1", [b.id, paused, cash, transfer, hours ? JSON.stringify(hours) : null, listed]);
  await audit(db, s.tenantId, s.userId, "branch.saved", b.id, { paused, cash, transferChanged: transfer !== b.transfer_details });
}

export async function planOf(q: Q, tenantId: string) {
  const [plan] = await q.query("SELECT p.* FROM tenants t JOIN plans p ON p.id = t.plan_id WHERE t.id=$1", [tenantId]);
  return plan;
}

const within = (max: number, count: number) => max < 0 || count < max;

/** A code the owner types into the agent. Works once, for ten minutes. */
export async function createPairingCode(db: Db, s: Session, branchId?: string) {
  requireShop(s, "manage");
  const branch = await ownBranch(db, s, branchId);
  return newPairingCode(db, s.tenantId!, branch.id, s.userId);
}

export async function newPairingCode(db: Db, tenantId: string, branchId: string, userId: string) {
  const code = `${shortCode(4)}-${shortCode(4)}`;
  await db.query("INSERT INTO pairing_codes (code_hash, branch_id, created_by, expires_at) VALUES ($1,$2,$3, now() + interval '10 minutes')", [sha256(code), branchId, userId]);
  await audit(db, tenantId, userId, "agent.pairing_code", branchId);
  return { code, expiresMinutes: 10 };
}

export async function listDevices(db: Db, s: Session, branchId?: string) {
  requireShop(s, "queue");
  const branch = await ownBranch(db, s, branchId);
  const agents = await db.query(
    `SELECT id, name, version, last_seen_at, revoked_at, (revoked_at IS NULL AND last_seen_at > now() - make_interval(secs => $2)) AS online
     FROM agents WHERE branch_id=$1 AND revoked_at IS NULL ORDER BY created_at`,
    [branch.id, limits.agentOfflineSeconds],
  );
  const printers = await db.query(
    "SELECT p.id, p.agent_id, p.system_name, p.label, p.capabilities, p.health, p.enabled FROM printers p JOIN agents a ON a.id=p.agent_id WHERE p.branch_id=$1 AND a.revoked_at IS NULL ORDER BY p.label",
    [branch.id],
  );
  return { agents, printers };
}

/** Switches a printer on, counting it against the plan. */
async function enablePrinter(q: Q, tenantId: string, printer: { id: string; enabled: boolean }) {
  if (printer.enabled) return;
  const plan = await planOf(q, tenantId);
  const [{ n }] = await q.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM printers p JOIN branches b ON b.id=p.branch_id JOIN agents a ON a.id=p.agent_id WHERE b.tenant_id=$1 AND p.enabled AND a.revoked_at IS NULL",
    [tenantId],
  );
  if (!within(plan.max_printers, n)) throw conflict(`Your ${plan.name} plan allows ${plan.max_printers} printer${plan.max_printers === 1 ? "" : "s"}. Upgrade to add more.`, "plan_limit");
  await q.query("UPDATE printers SET enabled=true WHERE id=$1", [printer.id]);
}

/** {bwPrinterId?, colourPrinterId?, autoPrint?}. A null printer means "whichever can". Choosing a printer switches it on. */
export async function applyPrintSettings(q: Q, tenantId: string, branchId: string, input: any) {
  await q.query("SELECT 1 FROM tenants WHERE id=$1 FOR UPDATE", [tenantId]);
  for (const [key, column] of [["bwPrinterId", "bw_printer_id"], ["colourPrinterId", "colour_printer_id"]] as const) {
    const id = input?.[key];
    if (id === undefined) continue;
    if (id !== null) {
      const [printer] = await q.query("SELECT p.id, p.enabled, p.capabilities FROM printers p JOIN agents a ON a.id=p.agent_id WHERE p.id=$1 AND p.branch_id=$2 AND a.revoked_at IS NULL", [uuid(id, "Printer"), branchId]);
      if (!printer) throw missing("That printer");
      if (column === "colour_printer_id" && !printer.capabilities.colour) throw bad("That printer can't print in colour.");
      await enablePrinter(q, tenantId, printer as { id: string; enabled: boolean });
    }
    await q.query(`UPDATE branches SET ${column}=$2 WHERE id=$1`, [branchId, id]);
  }
  if (typeof input?.autoPrint === "boolean") await q.query("UPDATE branches SET auto_print=$2 WHERE id=$1", [branchId, input.autoPrint]);
  // The printer already set up in Windows for photo paper or high quality. null clears it.
  for (const key of PRESET_KEYS) {
    const id = input?.presets?.[key];
    if (id === undefined) continue;
    if (id === null) {
      await q.query("UPDATE branches SET presets = presets - $2::text WHERE id=$1", [branchId, key]);
      continue;
    }
    const [printer] = await q.query("SELECT p.id FROM printers p JOIN agents a ON a.id=p.agent_id WHERE p.id=$1 AND p.branch_id=$2 AND a.revoked_at IS NULL", [uuid(id, "Printer"), branchId]);
    if (!printer) throw missing("That printer");
    await q.query("UPDATE branches SET presets = presets || jsonb_build_object($2::text, $3::text) WHERE id=$1", [branchId, key, printer.id]);
  }
}

export async function savePrintSettings(db: Db, s: Session, input: any) {
  requireShop(s, "manage");
  const branch = await ownBranch(db, s, input.branchId);
  await db.tx((q) => applyPrintSettings(q, s.tenantId!, branch.id, input));
  await audit(db, s.tenantId, s.userId, "printing.settings", branch.id);
}

const QR_KINDS = ["jazzcash", "easypaisa", "bank"];

/** The shop's payment QR. Where customers send money, so the owner's alone. */
export async function saveQr(db: Db, s: Session, kind: string, bytes: Uint8Array, branchId?: string) {
  requireShop(s, "owner");
  const branch = await ownBranch(db, s, branchId);
  if (!QR_KINDS.includes(kind)) throw missing("That payment type");
  if (!bytes.length) {
    await db.query("DELETE FROM shop_qr WHERE branch_id=$1 AND kind=$2", [branch.id, kind]);
  } else {
    const mime = imageMime(bytes);
    await db.query(
      `INSERT INTO shop_qr (branch_id, kind, mime, image) VALUES ($1,$2,$3,$4)
       ON CONFLICT (branch_id, kind) DO UPDATE SET mime=excluded.mime, image=excluded.image, updated_at=now()`,
      [branch.id, kind, mime, Buffer.from(bytes).toString("base64")],
    );
  }
  await audit(db, s.tenantId, s.userId, bytes.length ? "qr.saved" : "qr.removed", branch.id, { kind });
}

/** Decided by the bytes: PNG or JPEG, nothing that can carry script. */
export function imageMime(bytes: Uint8Array) {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  throw bad("Upload a PNG or JPG picture of the QR code.", "bad_type");
}

export const qrKinds = async (q: Q, branchId: string) => (await q.query<{ kind: string }>("SELECT kind FROM shop_qr WHERE branch_id=$1 ORDER BY kind", [branchId])).map((r) => r.kind);

export async function qrImage(db: Db, slug: string, kind: string) {
  const [row] = await db.query("SELECT q.mime, q.image FROM shop_qr q JOIN branches b ON b.id=q.branch_id WHERE b.slug=$1 AND q.kind=$2", [slug, kind]);
  if (!row) throw missing("That QR code");
  return { mime: row.mime as string, bytes: Buffer.from(row.image, "base64") };
}

export async function setPrinter(db: Db, s: Session, printerId: string, input: any) {
  requireShop(s, "manage");
  await db.tx(async (q) => {
    // Locking the tenant row makes two switches at once count one after the other.
    await q.query("SELECT 1 FROM tenants WHERE id=$1 FOR UPDATE", [s.tenantId]);
    const [printer] = await q.query("SELECT p.* FROM printers p JOIN branches b ON b.id=p.branch_id WHERE p.id=$1 AND b.tenant_id=$2", [uuid(printerId, "Printer"), s.tenantId]);
    if (!printer || (s.branchId && printer.branch_id !== s.branchId)) throw missing("That printer");
    if (input.test === true) await q.query("UPDATE printers SET test_requested_at=now() WHERE id=$1", [printer.id]);
    if (input.enabled === true) await enablePrinter(q, s.tenantId!, printer as any);
    if (input.enabled === false) {
      await q.query("UPDATE printers SET enabled=false WHERE id=$1", [printer.id]);
      await q.query("UPDATE branches SET bw_printer_id=NULLIF(bw_printer_id,$2::uuid), colour_printer_id=NULLIF(colour_printer_id,$2::uuid) WHERE id=$1", [printer.branch_id, printer.id]);
    }
    await audit(q, s.tenantId, s.userId, "printer.changed", printer.id, { enabled: input.enabled, test: input.test });
  });
}

export async function revokeAgent(db: Db, s: Session, agentId: string) {
  requireShop(s, "manage");
  const rows = await db.query("UPDATE agents a SET revoked_at=now() FROM branches b WHERE a.branch_id=b.id AND a.id=$1 AND b.tenant_id=$2 AND a.revoked_at IS NULL RETURNING a.id", [uuid(agentId, "Agent"), s.tenantId]);
  if (!rows.length) throw missing("That computer");
  await audit(db, s.tenantId, s.userId, "agent.revoked", agentId);
}

export async function listStaff(db: Db, s: Session) {
  requireShop(s, "owner");
  return db.query("SELECT u.id, u.name, u.email, m.role, m.active, m.branch_id FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.tenant_id=$1 ORDER BY u.created_at", [s.tenantId]);
}

export async function addStaff(db: Db, s: Session, input: any) {
  requireShop(s, "owner");
  const name = text(input.name, "Name", { max: 100 });
  const email = checkEmail(input.email);
  const hash = await hashPassword(checkNewPassword(input.password));
  const role = input.role === "manager" ? "manager" : "counter";
  await db.tx(async (q) => {
    await q.query("SELECT 1 FROM tenants WHERE id=$1 FOR UPDATE", [s.tenantId]);
    const plan = await planOf(q, s.tenantId!);
    // The plan counts staff besides the owner's own login.
    const [{ n }] = await q.query<{ n: number }>("SELECT count(*)::int AS n FROM memberships WHERE tenant_id=$1 AND active AND role <> 'owner'", [s.tenantId]);
    if (!within(plan.max_staff, n)) throw conflict(`Your ${plan.name} plan allows ${plan.max_staff} staff login${plan.max_staff === 1 ? "" : "s"}.`, "plan_limit");
    if ((await q.query("SELECT 1 FROM users WHERE email=$1", [email])).length) throw conflict("An account with this email already exists.", "email_taken");
    const id = randomUUID();
    await q.query("INSERT INTO users (id, email, name, password_hash) VALUES ($1,$2,$3,$4)", [id, email, name, hash]);
    await q.query("INSERT INTO memberships (user_id, tenant_id, role) VALUES ($1,$2,$3)", [id, s.tenantId, role]);
    await audit(q, s.tenantId, s.userId, "staff.added", id, { role });
  });
}

export async function removeStaff(db: Db, s: Session, userId: string) {
  requireShop(s, "owner");
  const rows = await db.query("UPDATE memberships SET active=false WHERE user_id=$1 AND tenant_id=$2 AND role <> 'owner' RETURNING user_id", [uuid(userId, "Staff"), s.tenantId]);
  if (!rows.length) throw missing("That staff login");
  await db.query("UPDATE users SET active=false WHERE id=$1", [userId]);
  await db.query("DELETE FROM sessions WHERE user_id=$1", [userId]);
  await audit(db, s.tenantId, s.userId, "staff.removed", userId);
}

export async function overview(db: Db, s: Session, branchId?: string) {
  requireShop(s, "queue");
  const branch = await ownBranch(db, s, branchId);
  // "Today" in Pakistan.
  const since = "date_trunc('day', now() AT TIME ZONE 'Asia/Karachi') AT TIME ZONE 'Asia/Karachi'";
  const [jobs] = await db.query(
    `SELECT count(*) FILTER (WHERE state='completed')::int AS printed,
            coalesce(sum(printed_pages) FILTER (WHERE state='completed'),0)::int AS pages,
            count(*) FILTER (WHERE state IN ('queued','claimed','downloading','submitting','submitted','printing'))::int AS waiting,
            count(*) FILTER (WHERE state='needs_attention')::int AS attention
     FROM print_jobs WHERE branch_id=$1 AND (created_at >= ${since} OR state IN ('queued','needs_attention'))`,
    [branch.id],
  );
  const money = s.role === "counter" ? null : await db.query(`SELECT kind, sum(amount_paisa)::bigint AS paisa FROM ledger_entries WHERE branch_id=$1 AND book='shop_print' AND created_at >= ${since} GROUP BY kind`, [branch.id]);
  const state = await kioskState(db, branch.id);
  const [tenant] = await db.query("SELECT t.name, t.approval, t.approval_note, t.tools_off, t.office_apps, p.name AS plan FROM tenants t JOIN plans p ON p.id=t.plan_id WHERE t.id=$1", [s.tenantId]);
  const invoices = s.role === "owner" ? await db.query("SELECT number, amount_paisa, status, created_at FROM subscription_invoices WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 12", [s.tenantId]) : [];
  const branches = await db.query("SELECT id, name, slug FROM branches WHERE tenant_id=$1 AND ($2::uuid IS NULL OR id=$2::uuid) ORDER BY created_at", [s.tenantId, s.branchId]);
  const standings = await standing(db, "shop", s.tenantId!);
  return {
    tenant, branches, invoices, jobs, money, kiosk: state,
    premium: standings.premium,
    crown: standings.crown,
    campaign: standings.campaign,
    shopCode: await shopCodeOf(db, s.tenantId!),
    walletOwedPaisa: s.role === "counter" ? null : await owedTo(db, s.tenantId!),
    qr: await qrKinds(db, branch.id),
    branch: { id: branch.id, name: branch.name, slug: branch.slug, autoPrint: branch.auto_print, bwPrinterId: branch.bw_printer_id, colourPrinterId: branch.colour_printer_id, paused: branch.paused, acceptCash: branch.accept_cash, listed: branch.listed, transferDetails: branch.transfer_details, openingHours: branch.opening_hours, presets: branch.presets, printing: await autoChoices(db, branch.id) },
    rates: await rates(db, branch.id),
    extraPrices: branch.extra_prices,
  };
}

/** The shop's queue: settings and money. A file name shows only when the customer asked the shop to print it;
 * the pages themselves can be opened with View, which is recorded. */
export async function queue(db: Db, s: Session, branchId?: string) {
  requireShop(s, "queue");
  const branch = await ownBranch(db, s, branchId);
  const orders = await db.query(
    `SELECT o.id, o.collection_code, o.total_paisa, o.pay_method, o.pay_state, o.created_at,
       CASE WHEN o.problem_closed_at IS NULL THEN o.problem END AS problem,
       (SELECT reference FROM payments WHERE order_id=o.id AND method='transfer' AND status='pending' LIMIT 1) AS transfer_reference,
       (SELECT id FROM refunds WHERE order_id=o.id AND status IN ('required','pending') LIMIT 1) AS refund_id
     FROM orders o WHERE o.branch_id=$1 AND (o.created_at > now() - interval '48 hours' OR o.pay_state IN ('refund_required','refund_pending') OR (o.problem IS NOT NULL AND o.problem_closed_at IS NULL))
     ORDER BY o.created_at DESC LIMIT 100`,
    [branch.id],
  );
  const jobs = orders.length
    ? await db.query(
        `SELECT j.id, j.order_id, j.seq, j.options, j.printed_pages, j.sheets, j.state, j.detail, j.by_hand,
           CASE WHEN j.by_hand THEN d.file_name END AS file_name,
           (d.deleted_at IS NULL AND d.print_key IS NOT NULL) AS can_view, d.product, d.product_count
         FROM print_jobs j JOIN documents d ON d.id=j.document_id
         WHERE j.order_id IN (SELECT jsonb_array_elements_text($1::jsonb)::uuid) ORDER BY j.seq`,
        [JSON.stringify(orders.map((o) => o.id))],
      )
    : [];
  return orders.map((o) => ({ ...o, jobs: jobs.filter((j) => j.order_id === o.id) }));
}

/** Prints done over the shop's own Wi-Fi while the internet was away: the record and the cash taken. No files, no file names. */
export async function offlineJobs(db: Db, s: Session, branchId?: string) {
  requireShop(s, "queue");
  const branch = await ownBranch(db, s, branchId);
  const jobs = await db.query(
    `SELECT id, device, copies, colour, duplex, pay, state, cash_paisa, happened_at
     FROM offline_jobs WHERE branch_id=$1 ORDER BY happened_at DESC LIMIT 100`,
    [branch.id],
  );
  const [totals] = await db.query<{ printed: number; cash_paisa: string }>(
    `SELECT count(*) FILTER (WHERE state IN ('printed','sent'))::int AS printed, COALESCE(sum(cash_paisa) FILTER (WHERE state IN ('printed','sent')), 0) AS cash_paisa
     FROM offline_jobs WHERE branch_id=$1 AND happened_at > now() - interval '30 days'`,
    [branch.id],
  );
  return { jobs, last30: { printed: totals.printed, cashPaisa: Number(totals.cash_paisa) } };
}
