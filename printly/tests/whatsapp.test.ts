import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { liveShop, pdfOf, world } from "./helpers.ts";
import type { World } from "./helpers.ts";
import { realType, useFetcher } from "../src/server/whatsapp.ts";

const SECRET = "test-app-secret";
let w: World;
let a: Awaited<ReturnType<typeof liveShop>>, b: Awaited<ReturnType<typeof liveShop>>;
let calls: { url: string; init?: RequestInit }[] = [];
let media: Record<string, { bytes: Uint8Array; size?: number }> = {};

before(async () => {
  process.env.WHATSAPP_APP_SECRET = SECRET;
  process.env.WHATSAPP_VERIFY_TOKEN = "verify-me";
  w = await world();
  a = await liveShop(w);
  b = await liveShop(w);
  // Meta, as the server sees it.
  useFetcher(async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    const auth = new Headers(init?.headers).get("authorization");
    if (/\/messages$/.test(url)) return Response.json({ messages: [{ id: `wamid.OUT${calls.length}` }] });
    if (/\/oauth\/access_token/.test(url)) return Response.json({ access_token: "token-from-code" });
    if (/subscribed_apps/.test(url)) return Response.json({ success: true });
    const m = /graph\.facebook\.com\/[^/]+\/([\w-]+)(\?|$)/.exec(url);
    if (url.startsWith("https://lookaside.fbsbx.com/")) {
      if (auth !== "Bearer tok-A") return new Response("no", { status: 401 });
      return new Response(new Uint8Array(media[url.split("/").pop()!].bytes));
    }
    if (m && media[m[1]]) return Response.json({ url: `https://lookaside.fbsbx.com/${m[1]}`, file_size: media[m[1]].size ?? media[m[1]].bytes.length });
    if (m && auth === "Bearer tok-A" && /^1000/.test(m[1])) return Response.json({ display_phone_number: "+92 300 0000001" });
    if (m && auth === "Bearer tok-B" && /^2000/.test(m[1])) return Response.json({ display_phone_number: "+92 300 0000002" });
    return Response.json({ error: { message: "Invalid token", code: 190 } }, { status: 401 });
  });
});
after(async () => { useFetcher(null); await w.db.close(); });

const sign = (body: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const hook = (phoneId: string, messages: any[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ object: "whatsapp_business_account", entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: phoneId }, contacts: [{ wa_id: "923001234567", profile: { name: "Ali" } }], messages, ...extra } }] }] });
const deliver = (body: string, sig = sign(body)) => w.call("POST", "/webhooks/whatsapp", { body, headers: { "x-hub-signature-256": sig } });
const text = (id: string, body: string) => ({ id, from: "923001234567", timestamp: "1790000000", type: "text", text: { body } });
const doc = (id: string, mediaId: string, filename: string) => ({ id, from: "923001234567", timestamp: "1790000100", type: "document", document: { id: mediaId, filename, mime_type: "application/pdf", caption: "please print" } });

async function connect(shop: typeof a, phone: string, token: string) {
  await w.ok("POST", "/shop/whatsapp/connect", { token: shop.owner, body: { phoneNumberId: phone, wabaId: "5550001", accessToken: token } });
}
const chats = (shop: typeof a) => w.ok("GET", "/shop/whatsapp/chats", { token: shop.owner });

test("before connecting, the state is disconnected and sample data is off the live path", async () => {
  const st = await w.ok("GET", "/shop/whatsapp", { token: a.owner });
  assert.equal(st.state, "disconnected");
  assert.equal(st.webhookReady, true);
});

test("connecting needs details Meta accepts, and keeps the token away from the browser", async () => {
  const bad = await w.call("POST", "/shop/whatsapp/connect", { token: a.owner, body: { phoneNumberId: "1000111", accessToken: "wrong" } });
  assert.equal(bad.status, 400);
  await connect(a, "1000111", "tok-A");
  const st = await w.ok("GET", "/shop/whatsapp", { token: a.owner });
  assert.equal(st.state, "connected");
  assert.equal(st.number, "+92 300 0000001");
  assert.ok(!JSON.stringify(st).includes("tok-A"));
  const [row] = await w.db.query("SELECT token_sealed FROM wa_accounts WHERE tenant_id=$1", [a.tenantId]);
  assert.ok(!row.token_sealed.includes("tok-A"));
  await connect(b, "2000222", "tok-B");
});

test("a number can belong to one shop only", async () => {
  const r = await w.call("POST", "/shop/whatsapp/connect", { token: b.owner, body: { phoneNumberId: "1000111", accessToken: "tok-A" } });
  assert.equal(r.status, 409);
});

test("the webhook handshake needs the right token", async () => {
  const ok = await w.call("GET", "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345");
  assert.equal(ok.status, 200);
  assert.equal(Buffer.from(ok.data).toString(), "12345");
  assert.equal((await w.call("GET", "/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1")).status, 403);
});

test("a webhook with a wrong or missing signature is refused and stores nothing", async () => {
  const body = hook("1000111", [text("wamid.BAD", "hello")]);
  assert.equal((await deliver(body, sign(body, "other-secret"))).status, 403);
  assert.equal((await w.call("POST", "/webhooks/whatsapp", { body })).status, 403);
  assert.equal((await chats(a)).length, 0);
});

test("a signed message reaches the shop that owns the number, and only that shop", async () => {
  const body = hook("1000111", [text("wamid.1", "Assalam o alaikum"), doc("wamid.2", "m-pdf", "Bill.pdf")]);
  assert.equal((await deliver(body)).status, 200);
  const list = await chats(a);
  assert.equal(list.length, 1);
  assert.equal(list[0].name, "Ali");
  assert.equal(list[0].unread, 2);
  assert.equal((await chats(b)).length, 0);
});

test("the same webhook sent again changes nothing", async () => {
  const body = hook("1000111", [text("wamid.1", "Assalam o alaikum"), doc("wamid.2", "m-pdf", "Bill.pdf")]);
  await deliver(body);
  await deliver(body);
  const [chat] = await chats(a);
  assert.equal(chat.unread, 2);
  const t = await w.ok("GET", `/shop/whatsapp/chats/${chat.id}`, { token: a.owner });
  assert.equal(t.messages.length, 2);
  assert.equal(t.messages[1].file_name, "Bill.pdf");
});

test("a number no shop owns is ignored", async () => {
  assert.equal((await deliver(hook("9999999", [text("wamid.X", "lost")]))).status, 200);
  assert.equal((await chats(b)).length, 0);
});

test("one shop cannot read another shop's chat or file", async () => {
  const [chat] = await chats(a);
  assert.equal((await w.call("GET", `/shop/whatsapp/chats/${chat.id}`, { token: b.owner })).status, 404);
  const t = await w.ok("GET", `/shop/whatsapp/chats/${chat.id}`, { token: a.owner });
  const file = t.messages.find((m: any) => m.file_name);
  assert.equal((await w.call("GET", `/shop/whatsapp/files/${file.id}`, { token: b.owner })).status, 404);
  assert.equal((await w.call("GET", `/shop/whatsapp/files/${file.id}`)).status, 401);
});

test("opening an attachment fetches it fresh from Meta, checks its real type, and sends it with no caching", async () => {
  media["m-pdf"] = { bytes: await pdfOf(1) };
  const [chat] = await chats(a);
  const t = await w.ok("GET", `/shop/whatsapp/chats/${chat.id}`, { token: a.owner });
  const file = t.messages.find((m: any) => m.file_name === "Bill.pdf");
  calls = [];
  const r = await w.call("GET", `/shop/whatsapp/files/${file.id}`, { token: a.owner });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("x-printley-opens"), "pdf");
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.equal(r.headers.get("content-type"), "application/pdf");
  assert.equal(Buffer.from(r.data.subarray(0, 5)).toString(), "%PDF-");
  const lookups = calls.filter((c) => /graph\.facebook\.com\/[^/]+\/m-pdf/.test(c.url));
  assert.equal(lookups.length, 1);
  await w.call("GET", `/shop/whatsapp/files/${file.id}`, { token: a.owner });
  assert.equal(calls.filter((c) => /graph\.facebook\.com\/[^/]+\/m-pdf/.test(c.url)).length, 2, "a new Meta link each time");
});

test("a file that claims to be a PDF but isn't is not offered as one", async () => {
  media["m-fake"] = { bytes: new TextEncoder().encode("MZ this is a program") };
  await deliver(hook("1000111", [doc("wamid.3", "m-fake", "Invoice.pdf")]));
  const [chat] = await chats(a);
  const t = await w.ok("GET", `/shop/whatsapp/chats/${chat.id}`, { token: a.owner });
  const file = t.messages.find((m: any) => m.file_name === "Invoice.pdf");
  const r = await w.call("GET", `/shop/whatsapp/files/${file.id}`, { token: a.owner });
  assert.equal(r.headers.get("x-printley-opens"), "download");
  assert.equal(r.headers.get("content-type"), "application/octet-stream");
});

test("a file too big to open is refused", async () => {
  media["m-big"] = { bytes: new Uint8Array(10), size: 60 * 1024 * 1024 };
  await deliver(hook("1000111", [doc("wamid.4", "m-big", "Huge.pdf")]));
  const [chat] = await chats(a);
  const t = await w.ok("GET", `/shop/whatsapp/chats/${chat.id}`, { token: a.owner });
  const file = t.messages.find((m: any) => m.file_name === "Huge.pdf");
  assert.equal((await w.call("GET", `/shop/whatsapp/files/${file.id}`, { token: a.owner })).status, 400);
});

test("real types are told from the bytes", () => {
  const zip = (part: string) => new Uint8Array(Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), Buffer.from(part)]));
  assert.equal(realType(zip("word/document.xml")), "docx");
  assert.equal(realType(zip("xl/workbook.xml")), "xlsx");
  assert.equal(realType(zip("word/document.xml vbaProject.bin")), "other");
  assert.equal(realType(new TextEncoder().encode("a,b\n1,2"), "list.csv"), "csv");
  assert.equal(realType(new TextEncoder().encode("a,b\n1,2"), "list.exe"), "other");
  assert.equal(realType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), "jpg");
});

test("a reply goes out through Meta and shows in the chat; a refusal is shown, not hidden", async () => {
  const [chat] = await chats(a);
  calls = [];
  await w.ok("POST", `/shop/whatsapp/chats/${chat.id}/send`, { token: a.owner, body: { text: "Ready at 5pm" } });
  const sent = calls.find((c) => /\/1000111\/messages$/.test(c.url))!;
  assert.equal(new Headers(sent.init?.headers).get("authorization"), "Bearer tok-A");
  assert.equal(JSON.parse(String(sent.init?.body)).to, "923001234567");
  const t = await w.ok("GET", `/shop/whatsapp/chats/${chat.id}`, { token: a.owner });
  assert.equal(t.messages.at(-1).body, "Ready at 5pm");
  assert.equal(t.messages.at(-1).direction, "out");
  // A delivery failure that Meta reports later shows on the message.
  const wamid = (await w.db.query("SELECT wamid FROM wa_messages WHERE body='Ready at 5pm'"))[0].wamid;
  const status = JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "1000111" }, statuses: [{ id: wamid, status: "failed", errors: [{ title: "Re-engagement message" }] }] } }] }] });
  await deliver(status);
  const again = await w.ok("GET", `/shop/whatsapp/chats/${chat.id}`, { token: a.owner });
  assert.equal(again.messages.at(-1).status, "failed");
  assert.equal(again.messages.at(-1).error, "Re-engagement message");
});

test("an attachment already printed asks before it is printed again", async () => {
  const [chat] = await chats(a);
  const t = await w.ok("GET", `/shop/whatsapp/chats/${chat.id}`, { token: a.owner });
  const file = t.messages.find((m: any) => m.file_name === "Bill.pdf");
  await w.ok("POST", `/shop/whatsapp/files/${file.id}/printed`, { token: a.owner, body: {} });
  const second = await w.call("POST", `/shop/whatsapp/files/${file.id}/printed`, { token: a.owner, body: {} });
  assert.equal(second.status, 409);
  assert.equal(second.data.code, "already_printed");
  await w.ok("POST", `/shop/whatsapp/files/${file.id}/printed`, { token: a.owner, body: { again: true } });
});

test("sample conversations load only for a shop that has no real number, and are labelled", async () => {
  const c = await liveShop(w);
  const st0 = await w.ok("GET", "/shop/whatsapp", { token: c.owner });
  assert.equal(st0.fixturesAllowed, true);
  await w.ok("POST", "/shop/whatsapp/fixture", { token: c.owner, body: {} });
  const st = await w.ok("GET", "/shop/whatsapp", { token: c.owner });
  assert.equal(st.state, "fixture");
  const list = await chats(c);
  assert.equal(list.length, 3);
  assert.ok(list.every((x: any) => x.name.startsWith("Sample")));
  const t = await w.ok("GET", `/shop/whatsapp/chats/${list.find((x: any) => x.name === "Sample: Bilal").id}`, { token: c.owner });
  const docx = t.messages.find((m: any) => m.file_name === "Letter.docx");
  const r = await w.call("GET", `/shop/whatsapp/files/${docx.id}`, { token: c.owner });
  assert.equal(r.headers.get("x-printley-opens"), "docs");
  assert.equal((await w.call("POST", "/shop/whatsapp/fixture", { token: a.owner, body: {} })).status, 409);
});

test("disconnecting removes the number so its messages are ignored", async () => {
  await w.ok("POST", "/shop/whatsapp/disconnect", { token: a.owner, body: {} });
  assert.equal((await w.ok("GET", "/shop/whatsapp", { token: a.owner })).state, "disconnected");
  const before = (await chats(a)).length;
  await deliver(hook("1000111", [text("wamid.after", "late")]));
  assert.equal((await chats(a)).length, before);
});

test("without the Meta app secret on the server no webhook is accepted", async () => {
  const keep = process.env.WHATSAPP_APP_SECRET;
  delete process.env.WHATSAPP_APP_SECRET;
  const body = hook("2000222", [text("wamid.nosecret", "hi")]);
  assert.equal((await deliver(body)).status, 403);
  process.env.WHATSAPP_APP_SECRET = keep;
});
