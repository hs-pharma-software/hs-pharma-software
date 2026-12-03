/** Super Admin > Mail: files sent with a message, and deleting spam; Queries: sending the Windows app. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fullSchemaDb } from "../catalog/fullDb.ts";
import { sqliteSql } from "./sqliteSql.ts";
import { cleanAttachments, deleteMessages, sendMail } from "@/server/mail";
import { sendWindowsToQuery } from "@/server/windowsRequest";

const T = "2026-12-03T00:00:00.000Z";
const b64 = (s: string) => Buffer.from(s).toString("base64");
const sa = { role: "super_admin", platformRole: null };

function setup() {
  const db = fullSchemaDb();
  const sql = sqliteSql(db);
  const ins = db.prepare(`INSERT INTO mail_messages (id, mailbox_id, direction, from_addr, subject, created_at) VALUES (?, ?, 'in', 'spam@x.com', 'Win!', ?)`);
  ins.run("m1", "mailbox-info", T); ins.run("m2", "mailbox-info", T); ins.run("m3", "mailbox-security", T);
  return { db, sql };
}

test("attachments: accepted, limited, and unsafe types refused", () => {
  assert.deepEqual(cleanAttachments([{ filename: "a/b\\c.pdf", content: b64("hello") }]).map((f) => [f.filename, f.size]), [["a_b_c.pdf", 5]]);
  assert.deepEqual(cleanAttachments(undefined), []);
  assert.throws(() => cleanAttachments([{ filename: "setup.exe", content: b64("x") }]), /cannot be sent/);
  assert.throws(() => cleanAttachments([{ filename: "a.txt", content: "not base64!" }]), /could not be read/);
  assert.throws(() => cleanAttachments(Array.from({ length: 6 }, () => ({ filename: "a.txt", content: b64("x") }))), /At most 5/);
  assert.throws(() => cleanAttachments([{ filename: "big.pdf", content: Buffer.alloc(3_100_000).toString("base64") }]), /too big/);
});

test("a sent message carries its files to the mail service and lists their names", async () => {
  const { db, sql } = setup();
  let body: Record<string, unknown> = {};
  const http = (async (_u: string, init: { body?: string }) => { body = JSON.parse(init.body ?? "{}"); return { status: 200, json: { id: "r1" } }; }) as never;
  await sendMail(sql, "admin:1", { mailboxId: "mailbox-info", to: "c@x.pk", subject: "Hi", body: "See file", attachments: [{ filename: "price.pdf", content: b64("pdf!") }] }, { http, apiKey: "k" });
  assert.deepEqual(body.attachments, [{ filename: "price.pdf", content: b64("pdf!") }]);
  const row = db.prepare(`SELECT attachments FROM mail_messages WHERE direction = 'out'`).get() as { attachments: string };
  assert.deepEqual(JSON.parse(row.attachments), [{ filename: "price.pdf", type: "", size: 4 }]);
});

test("delete removes only the chosen messages, inside the mailbox given", async () => {
  const { db, sql } = setup();
  await assert.rejects(deleteMessages(sql, []), /Choose/);
  assert.equal((await deleteMessages(sql, ["m1", "m3"], "mailbox-info")).deleted, 1);
  const left = (db.prepare(`SELECT id FROM mail_messages ORDER BY id`).all() as { id: string }[]).map((r) => r.id);
  assert.deepEqual(left, ["m2", "m3"]);
});

test("Queries: the Windows application goes to the query's email, or one typed; Super Admin only", async () => {
  const db = fullSchemaDb();
  const sql = sqliteSql(db);
  db.prepare(`INSERT INTO site_queries (id, submission_key, kind, name, business_type, email, status, created_at) VALUES ('q1', 'k1', 'contact', 'Dr Ali', 'Pharmacy', 'ali@x.pk', 'unread', ?)`).run(T);
  const sent: { to: string; subject: string; text: string }[] = [];
  const send = async (m: { to: string; subject: string; text: string }) => { sent.push(m); };
  const r = await sendWindowsToQuery(sql, sa, send as never, { id: "q1", withLogin: false });
  assert.equal(r.sentTo, "ali@x.pk");
  assert.match(sent[0].text, /Download MAVIN/i);
  await sendWindowsToQuery(sql, sa, send as never, { id: "q1", email: "other@x.pk" });
  assert.equal(sent[1].to, "other@x.pk");
  await assert.rejects(sendWindowsToQuery(sql, sa, send as never, { id: "q1", email: "bad" }), /valid email/);
  await assert.rejects(sendWindowsToQuery(sql, sa, null, { id: "q1" }), /not connected/);
  await assert.rejects(sendWindowsToQuery(sql, sa, send as never, { id: "nope" }), /not found/);
  await assert.rejects(sendWindowsToQuery(sql, { role: "owner" }, send as never, { id: "q1" }), /platform owner/);
});
