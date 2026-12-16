/**
 * The shop's WhatsApp inbox, through Meta's official WhatsApp Business Platform (Cloud API).
 *
 * - Meta tells us about messages by webhook. Every webhook is checked against its signature
 *   (HMAC-SHA256 with the Meta app's secret) before anything in it is read, and a message
 *   Meta sends twice is stored once.
 * - The number a message came to decides which shop it belongs to. Nothing else does.
 * - The shop's access token is encrypted in the database. It is never sent to a browser.
 * - A customer's file is not stored here. It is fetched from Meta (with a fresh media link) each
 *   time an authorised member of the shop opens it, and its real type is checked.
 *
 * Set on the server: WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN (and, for one-click Coexistence
 * sign-up, WHATSAPP_APP_ID and WHATSAPP_CONFIG_ID). Without WHATSAPP_APP_SECRET no webhook is accepted.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { can, requireShop } from "./auth.ts";
import type { Session } from "./auth.ts";
import { isProduction } from "./config.ts";
import type { Db, Q } from "./db.ts";
import { open, seal } from "./gateways.ts";
import { AppError, audit, bad, conflict, denied, missing, text, uuid } from "./util.ts";

export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const GRAPH = () => `https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_VERSION || "v21.0"}`;

export type Fetcher = typeof fetch;
let fetcher: Fetcher = (...args) => fetch(...args);
/** Tests answer Meta's servers themselves. */
export const useFetcher = (f: Fetcher | null) => void (fetcher = f ?? ((...args) => fetch(...args)));

export const configured = () => ({ webhook: !!process.env.WHATSAPP_APP_SECRET && !!process.env.WHATSAPP_VERIFY_TOKEN, embedded: !!(process.env.WHATSAPP_APP_ID && process.env.WHATSAPP_CONFIG_ID && process.env.WHATSAPP_APP_SECRET) });

/** The types an attachment can really be, from its first bytes. */
export type RealType = "pdf" | "docx" | "xlsx" | "pptx" | "csv" | "jpg" | "png" | "webp" | "other";
export function realType(bytes: Uint8Array, name = ""): RealType {
  const b = Buffer.from(bytes.subarray(0, 16));
  if (b.subarray(0, 5).toString() === "%PDF-") return "pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP") return "webp";
  if (b[0] === 0x50 && b[1] === 0x4b) {
    const zip = Buffer.from(bytes);
    if (zip.includes("vbaProject.bin")) return "other";
    if (zip.includes("word/document.xml")) return "docx";
    if (zip.includes("xl/workbook.xml")) return "xlsx";
    if (zip.includes("ppt/presentation.xml")) return "pptx";
    return "other";
  }
  // Plain text that is a table: only with a .csv name, and only if it really is text.
  if (/\.csv$/i.test(name) && !Buffer.from(bytes.subarray(0, 2048)).includes(0)) return "csv";
  return "other";
}
const MIME: Record<RealType, string> = {
  pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", csv: "text/csv", jpg: "image/jpeg", png: "image/png", webp: "image/webp", other: "application/octet-stream",
};
/** What the screen offers for each kind of file. */
export const OPENS: Record<RealType, "pdf" | "docs" | "sheets" | "photo" | "download"> = { pdf: "pdf", docx: "docs", xlsx: "sheets", csv: "sheets", jpg: "photo", png: "photo", webp: "photo", pptx: "download", other: "download" };

// ── The shop's connection ──

async function account(q: Q, tenantId: string) {
  const [a] = await q.query("SELECT * FROM wa_accounts WHERE tenant_id=$1", [tenantId]);
  return a ?? null;
}
const token = (a: Record<string, any>) => (a.token_sealed ? open(a.token_sealed) : "");

export async function status(db: Db, s: Session) {
  const { tenantId } = requireShop(s, "queue");
  const a = await account(db, tenantId);
  const cfg = configured();
  return {
    state: !a ? "disconnected" : a.mode === "fixture" ? "fixture" : a.status,
    number: a?.display_phone ?? "",
    error: a?.last_error ?? "",
    canManage: can(s, "manage"),
    embedded: cfg.embedded ? { appId: process.env.WHATSAPP_APP_ID, configId: process.env.WHATSAPP_CONFIG_ID } : null,
    webhookReady: cfg.webhook,
    // Sample conversations are for trying the screen out, never in front of real customers.
    fixturesAllowed: !isProduction() || process.env.WHATSAPP_FIXTURES === "1",
  };
}

/** A shop connects with the numbers from its Meta app: its own phone number id and a permanent access token. */
export async function connect(db: Db, s: Session, input: any) {
  const { tenantId } = requireShop(s, "manage");
  const phoneId = text(input.phoneNumberId, "Phone number ID", { max: 40 });
  if (!/^\d{5,25}$/.test(phoneId)) throw bad("The phone number ID is only digits.");
  const waba = text(input.wabaId, "WhatsApp Business account ID", { max: 40, optional: true });
  if (waba && !/^\d{5,25}$/.test(waba)) throw bad("The account ID is only digits.");
  const secret = text(input.accessToken, "Access token", { max: 600 });
  // Meta's own answer decides: the token must be able to read that number.
  const res = await fetcher(`${GRAPH()}/${phoneId}?fields=display_phone_number,verified_name`, { headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!res) throw new AppError(502, "meta_unreachable", "Couldn't reach WhatsApp. Check the internet connection and try again.");
  if (!res.ok) throw bad("WhatsApp didn't accept those details. Check the phone number ID and the access token.", "meta_refused");
  const info = (await res.json().catch(() => ({}))) as { display_phone_number?: string };
  const taken = await db.query("SELECT tenant_id FROM wa_accounts WHERE phone_number_id=$1 AND tenant_id<>$2", [phoneId, tenantId]);
  if (taken.length) throw conflict("That WhatsApp number is already connected to another shop.");
  await db.query(
    `INSERT INTO wa_accounts (tenant_id, phone_number_id, waba_id, display_phone, token_sealed, mode, status, connected_at)
     VALUES ($1,$2,$3,$4,$5,'live','connected', now())
     ON CONFLICT (tenant_id) DO UPDATE SET phone_number_id=$2, waba_id=$3, display_phone=$4, token_sealed=$5, mode='live', status='connected', last_error='', connected_at=now()`,
    [tenantId, phoneId, waba, String(info.display_phone_number ?? "").slice(0, 30), seal(secret)],
  );
  // Ask Meta to send this number's messages to us (best effort: a missing permission shows as an error on the card).
  if (waba) await fetcher(`${GRAPH()}/${waba}/subscribed_apps`, { method: "POST", headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(15_000) }).catch(() => {});
  await audit(db, tenantId, s.userId, "whatsapp.connected", phoneId);
}

/** One-click Coexistence sign-up: Meta's Embedded Signup hands back a code that is traded for the shop's token. */
export async function connectEmbedded(db: Db, s: Session, input: any) {
  const { tenantId } = requireShop(s, "manage");
  const cfg = configured();
  if (!cfg.embedded) throw conflict("One-click sign-up isn't set up on this server yet. Use the phone number ID and token instead.");
  const code = text(input.code, "Code", { max: 600 });
  const phoneId = text(input.phoneNumberId, "Phone number ID", { max: 40 });
  const waba = text(input.wabaId, "Account ID", { max: 40 });
  const url = `${GRAPH()}/oauth/access_token?client_id=${encodeURIComponent(process.env.WHATSAPP_APP_ID!)}&client_secret=${encodeURIComponent(process.env.WHATSAPP_APP_SECRET!)}&code=${encodeURIComponent(code)}`;
  const res = await fetcher(url, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
  const body = res?.ok ? ((await res.json().catch(() => ({}))) as { access_token?: string }) : {};
  if (!body.access_token) throw bad("WhatsApp didn't complete the sign-up. Try again.", "meta_refused");
  await connect(db, s, { phoneNumberId: phoneId, wabaId: waba, accessToken: body.access_token });
}

export async function disconnect(db: Db, s: Session) {
  const { tenantId } = requireShop(s, "manage");
  await db.query("DELETE FROM wa_accounts WHERE tenant_id=$1", [tenantId]);
  await audit(db, tenantId, s.userId, "whatsapp.disconnected", tenantId);
}

// ── Webhook ──

export function webhookChallenge(query: URLSearchParams) {
  const expected = process.env.WHATSAPP_VERIFY_TOKEN;
  const given = query.get("hub.verify_token") ?? "";
  if (!expected || query.get("hub.mode") !== "subscribe" || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) throw denied("Not allowed");
  return query.get("hub.challenge") ?? "";
}

export function signatureOk(raw: Uint8Array, header: string) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return false;
  const want = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
  return header.length === want.length && timingSafeEqual(Buffer.from(header), Buffer.from(want));
}

const preview = (kind: string, body: string, file: string) => (kind === "text" ? body : body || (file ? `📎 ${file}` : `[${kind}]`)).slice(0, 120);

async function storeIncoming(q: Q, tenantId: string, m: any, contactName: string) {
  const wamid = String(m.id ?? "").slice(0, 200);
  const from = String(m.from ?? "").replace(/\D/g, "").slice(0, 20);
  if (!wamid || !from) return;
  const kind = String(m.type ?? "text").slice(0, 20);
  const media = m[kind] ?? {};
  const body = kind === "text" ? String(m.text?.body ?? "").slice(0, 4000) : String(media.caption ?? "").slice(0, 1000);
  const when = Number(m.timestamp) ? new Date(Number(m.timestamp) * 1000) : new Date();
  const fileName = String(media.filename ?? "").replace(/[\\/\0]/g, "").slice(0, 120);
  const [conv] = await q.query(
    `INSERT INTO wa_conversations (tenant_id, wa_id, name) VALUES ($1,$2,$3)
     ON CONFLICT (tenant_id, wa_id) DO UPDATE SET name = CASE WHEN $3<>'' THEN $3 ELSE wa_conversations.name END RETURNING id`,
    [tenantId, from, contactName.slice(0, 80)],
  );
  const inserted = await q.query(
    `INSERT INTO wa_messages (tenant_id, conversation_id, wamid, direction, kind, body, media_id, mime, file_name, size, at)
     VALUES ($1,$2,$3,'in',$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (tenant_id, wamid) DO NOTHING RETURNING id`,
    [tenantId, conv.id, wamid, kind, body, String(media.id ?? "").slice(0, 200), String(media.mime_type ?? "").slice(0, 100), fileName, Math.min(Number(media.file_size) || 0, 2_000_000_000), when],
  );
  // A repeat of a message already stored changes nothing, not even the unread count.
  if (inserted.length) await q.query("UPDATE wa_conversations SET last_at=GREATEST(last_at,$2), last_preview=$3, unread=unread+1 WHERE id=$1", [conv.id, when, preview(kind, body, fileName)]);
}

/** Reads one webhook delivery. Returns false when the signature is wrong. */
export async function receiveWebhook(db: Db, raw: Uint8Array, signature: string): Promise<boolean> {
  if (!signatureOk(raw, signature)) return false;
  let payload: any;
  try {
    payload = JSON.parse(Buffer.from(raw).toString());
  } catch {
    return true; // signed but not ours to read: acknowledge so Meta doesn't keep retrying
  }
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const v = change?.value;
      const phoneId = String(v?.metadata?.phone_number_id ?? "");
      if (!phoneId) continue;
      const [acct] = await db.query("SELECT tenant_id FROM wa_accounts WHERE phone_number_id=$1 AND mode='live'", [phoneId]);
      if (!acct) continue; // a number no shop here owns
      const names = new Map<string, string>((v.contacts ?? []).map((c: any) => [String(c.wa_id), String(c.profile?.name ?? "")]));
      for (const m of Array.isArray(v.messages) ? v.messages : []) await storeIncoming(db, acct.tenant_id, m, names.get(String(m.from)) ?? "");
      for (const st of Array.isArray(v.statuses) ? v.statuses : []) {
        const failed = st.status === "failed";
        const reason = failed ? String(st.errors?.[0]?.title ?? st.errors?.[0]?.message ?? "WhatsApp couldn't deliver this").slice(0, 200) : "";
        await db.query("UPDATE wa_messages SET status=$3, error=$4 WHERE tenant_id=$1 AND wamid=$2 AND direction='out'", [acct.tenant_id, String(st.id ?? ""), String(st.status ?? "").slice(0, 20), reason]);
      }
    }
  }
  return true;
}

// ── Reading and replying ──

export async function conversations(db: Db, s: Session) {
  const { tenantId } = requireShop(s, "queue");
  return db.query("SELECT id, wa_id, name, last_at, last_preview, unread FROM wa_conversations WHERE tenant_id=$1 ORDER BY last_at DESC LIMIT 100", [tenantId]);
}

export async function thread(db: Db, s: Session, conversationId: string) {
  const { tenantId } = requireShop(s, "queue");
  const id = uuid(conversationId, "Chat");
  const [conv] = await db.query("SELECT id, wa_id, name FROM wa_conversations WHERE id=$1 AND tenant_id=$2", [id, tenantId]);
  if (!conv) throw missing("That chat");
  await db.query("UPDATE wa_conversations SET unread=0 WHERE id=$1", [id]);
  const messages = await db.query("SELECT id, direction, kind, body, file_name, mime, size, status, error, at, printed_at, printed_by FROM wa_messages WHERE conversation_id=$1 AND tenant_id=$2 ORDER BY at DESC LIMIT 200", [id, tenantId]);
  return { conversation: conv, messages: messages.reverse() };
}

export async function reply(db: Db, s: Session, conversationId: string, input: any) {
  const { tenantId } = requireShop(s, "queue");
  const id = uuid(conversationId, "Chat");
  const body = text(input.text, "Message", { max: 4000 });
  const [conv] = await db.query("SELECT id, wa_id FROM wa_conversations WHERE id=$1 AND tenant_id=$2", [id, tenantId]);
  if (!conv) throw missing("That chat");
  const a = await account(db, tenantId);
  if (!a) throw conflict("WhatsApp isn't connected for this shop.");
  let wamid: string, error = "", state = "sent";
  if (a.mode === "fixture") {
    wamid = `fixture.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
    state = "fixture";
  } else {
    const res = await fetcher(`${GRAPH()}/${a.phone_number_id}/messages`, {
      method: "POST", headers: { authorization: `Bearer ${token(a)}`, "content-type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to: conv.wa_id, type: "text", text: { body } }), signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    if (!res) { await db.query("UPDATE wa_accounts SET status='unavailable', last_error='Couldn''t reach WhatsApp' WHERE tenant_id=$1", [tenantId]); throw new AppError(502, "meta_unreachable", "Couldn't reach WhatsApp. Your message was not sent."); }
    const data = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) {
      const why = String(data?.error?.message ?? "WhatsApp refused this message").slice(0, 200);
      // A closed 24-hour window or a revoked token is the shop's to see, not a server fault.
      if (res.status === 401 || data?.error?.code === 190) await db.query("UPDATE wa_accounts SET status='unavailable', last_error='The access token was refused. Connect again.' WHERE tenant_id=$1", [tenantId]);
      throw bad(why, "meta_refused");
    }
    wamid = String(data?.messages?.[0]?.id ?? "");
    if (!wamid) throw new AppError(502, "meta_odd", "WhatsApp gave an answer we couldn't read. Check the chat before sending again.");
  }
  await db.query("INSERT INTO wa_messages (tenant_id, conversation_id, wamid, direction, kind, body, status, error) VALUES ($1,$2,$3,'out','text',$4,$5,$6) ON CONFLICT (tenant_id, wamid) DO NOTHING", [tenantId, id, wamid, body, state, error]);
  await db.query("UPDATE wa_conversations SET last_at=now(), last_preview=$2 WHERE id=$1", [id, `You: ${body}`.slice(0, 120)]);
}

/** A customer's attachment, fetched fresh from Meta, checked, and handed to the person who asked. */
export async function attachment(db: Db, s: Session, messageId: string) {
  const { tenantId } = requireShop(s, "queue");
  const id = uuid(messageId, "File");
  const [m] = await db.query("SELECT * FROM wa_messages WHERE id=$1 AND tenant_id=$2 AND direction='in'", [id, tenantId]);
  if (!m || !m.media_id) throw missing("That file");
  const a = await account(db, tenantId);
  if (!a) throw conflict("WhatsApp isn't connected for this shop.");
  let bytes: Uint8Array;
  if (a.mode === "fixture" || m.media_id.startsWith("fixture:")) bytes = await fixtureFile(m.media_id);
  else {
    const auth = { authorization: `Bearer ${token(a)}` };
    // Meta's media links are short-lived: ask for a new one every time.
    const meta = await fetcher(`${GRAPH()}/${encodeURIComponent(m.media_id)}`, { headers: auth, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (!meta?.ok) throw new AppError(502, "meta_unreachable", "WhatsApp didn't give the file. Try again, or ask the customer to send it again.");
    const info = (await meta.json().catch(() => ({}))) as { url?: string; file_size?: number };
    if (!info.url || !/^https:\/\/[\w.-]+\.(fbcdn\.net|facebook\.com|whatsapp\.net|fbsbx\.com)\//.test(info.url)) throw new AppError(502, "meta_odd", "WhatsApp gave an address we don't trust.");
    if ((info.file_size ?? 0) > MAX_MEDIA_BYTES) throw bad("This file is too big to open here.", "too_big");
    const file = await fetcher(info.url, { headers: auth, signal: AbortSignal.timeout(60_000) }).catch(() => null);
    if (!file?.ok) throw new AppError(502, "meta_unreachable", "WhatsApp didn't give the file. Try again.");
    if (Number(file.headers.get("content-length") ?? 0) > MAX_MEDIA_BYTES) throw bad("This file is too big to open here.", "too_big");
    bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length > MAX_MEDIA_BYTES) throw bad("This file is too big to open here.", "too_big");
  }
  const type = realType(bytes, m.file_name);
  return { bytes, type, mime: MIME[type], name: m.file_name || `WhatsApp ${m.kind}`, opens: OPENS[type], printedAt: m.printed_at };
}

/** Staff sent an attachment to a printer. A second time needs them to say so. */
export async function markPrinted(db: Db, s: Session, messageId: string, input: any) {
  const { tenantId } = requireShop(s, "queue");
  const id = uuid(messageId, "File");
  const [m] = await db.query("SELECT printed_at, printed_by FROM wa_messages WHERE id=$1 AND tenant_id=$2 AND direction='in'", [id, tenantId]);
  if (!m) throw missing("That file");
  if (m.printed_at && input?.again !== true) throw conflict(`This file was already printed by ${m.printed_by || "someone"} at ${new Date(m.printed_at).toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" })}. Print it again only if the customer asked.`, "already_printed");
  await db.query("UPDATE wa_messages SET printed_at=now(), printed_by=$3 WHERE id=$1 AND tenant_id=$2", [id, tenantId, s.name.slice(0, 80)]);
  await audit(db, tenantId, s.userId, "whatsapp.printed", id);
}

// ── Sample conversations, clearly marked, for trying the screen out ──

async function fixtureFile(key: string): Promise<Uint8Array> {
  const kind = key.replace("fixture:", "");
  if (kind === "pdf") {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    page.drawText("SAMPLE: invoice sent over WhatsApp", { x: 60, y: 760, size: 18, font: await doc.embedFont(StandardFonts.Helvetica) });
    return doc.save();
  }
  if (kind === "csv") return new TextEncoder().encode("Item,Qty,Price\nPaper A4,2,1200\nToner,1,9500\n");
  if (kind === "png") return Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  if (kind === "docx") {
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    zip.file("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file("word/document.xml", '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>SAMPLE letter sent over WhatsApp</w:t></w:r></w:p></w:body></w:document>');
    return zip.generateAsync({ type: "uint8array", compression: "STORE" });
  }
  return new TextEncoder().encode("PK\u0003\u0004 a file that cannot be opened here");
}

export async function loadFixture(db: Db, s: Session) {
  const { tenantId } = requireShop(s, "manage");
  if (isProduction() && process.env.WHATSAPP_FIXTURES !== "1") throw denied("Sample conversations are not available on the live server.");
  const a = await account(db, tenantId);
  if (a && a.mode === "live") throw conflict("This shop is connected to a real WhatsApp number. Disconnect it before loading samples.");
  await db.query(
    `INSERT INTO wa_accounts (tenant_id, phone_number_id, display_phone, mode, status) VALUES ($1,$2,'SAMPLE NUMBER','fixture','connected')
     ON CONFLICT (tenant_id) DO UPDATE SET mode='fixture', status='connected'`,
    [tenantId, `fixture-${tenantId}`],
  );
  const people: [string, string, [string, string, string, string][]][] = [
    ["923001110001", "Sample: Ayesha", [["text", "Assalam o alaikum, I need 20 copies of this invoice", "", ""], ["document", "", "Invoice.pdf", "fixture:pdf"]]],
    ["923001110002", "Sample: Bilal", [["document", "Please print this letter", "Letter.docx", "fixture:docx"], ["document", "And this list", "Prices.csv", "fixture:csv"]]],
    ["923001110003", "Sample: Sana", [["image", "Passport photos please", "", "fixture:png"], ["document", "", "Slides.zip", "fixture:zip"]]],
  ];
  let n = 0;
  for (const [wa, name, msgs] of people) {
    for (const [kind, body, file, media] of msgs) {
      await storeIncoming(db, tenantId, { id: `fixture.${tenantId}.${wa}.${++n}`, from: wa, type: kind, timestamp: String(Math.floor(Date.now() / 1000) - 600 + n * 30), text: { body }, [kind]: { id: media, caption: kind === "text" ? undefined : body, filename: file, mime_type: "" } }, name);
    }
  }
  await audit(db, tenantId, s.userId, "whatsapp.fixture", tenantId);
}
