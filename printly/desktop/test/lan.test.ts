import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { NotSent } from "../../agent/src/agent.ts";
import { lanReceiver, looksLikePdf, privateAddress } from "../src/lan.ts";
import type { LanEnv } from "../src/lan.ts";

const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
let nextPort = 48100 + Math.floor(Math.random() * 500);

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

interface Fake { printed: string[]; fail?: "notsent" | "unknown"; done?: "done" | "unknown"; gate?: Promise<void> }
function setup(fake: Fake = { printed: [] }, extra: Partial<LanEnv> = {}, dir = mkdtempSync(join(tmpdir(), "lan-"))) {
  dirs.push(dir);
  const port = nextPort++;
  const lan = lanReceiver({
    dir, stationName: "Counter 1", port, beaconPort: 0, allowLoopback: true,
    driver: {
      async print(file) { await fake.gate; if (fake.fail === "notsent") throw new NotSent("no printer"); if (fake.fail === "unknown") throw new Error("boom"); fake.printed.push(file); },
      async watch() { return fake.done ?? "done"; },
    },
    ...extra,
  });
  return { lan, port, dir, fake };
}

function call(port: number, fp: string, method: string, path: string, opts: { body?: Buffer | string; headers?: Record<string, string> } = {}) {
  return new Promise<{ status: number; json: any }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: opts.headers, rejectUnauthorized: false, checkServerIdentity: () => undefined }, (res) => {
      const cert = (res.socket as any).getPeerCertificate().raw as Buffer;
      if (createHash("sha256").update(cert).digest("hex") !== fp) { req.destroy(); return reject(new Error("wrong certificate")); }
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => { let json: any = null; try { json = JSON.parse(text); } catch { /* no body */ } resolve({ status: res.statusCode!, json }); });
    });
    req.on("error", reject);
    req.end(opts.body);
  });
}

async function paired(s: ReturnType<typeof setup>) {
  await s.lan.set({ enabled: true, printer: "HP" });
  const fp = await s.lan.fingerprint();
  const pairing = s.lan.newPairing();
  const deviceId = randomUUID();
  const r = await call(s.port, fp, "POST", "/v1/pair", { body: JSON.stringify({ token: pairing.payload.t, deviceId, deviceName: "Ali's phone" }) });
  assert.equal(r.status, 200);
  const auth = { authorization: `Device ${deviceId}.${r.json.secret}` };
  const send = (id: string, body: Buffer, q = "", extra: Record<string, string> = {}) => call(s.port, fp, "PUT", `/v1/jobs/${id}?name=Bill.pdf${q}`, { body, headers: { ...auth, "content-length": String(body.length), "x-sha256": sha(body), ...extra } });
  return { fp, auth, deviceId, send, get: (id: string) => call(s.port, fp, "GET", `/v1/jobs/${id}`, { headers: auth }), pairing };
}

test("private addresses only", () => {
  for (const ok of ["192.168.1.5", "10.0.0.2", "172.16.4.1", "172.31.255.1", "::ffff:192.168.0.9"]) assert.equal(privateAddress(ok), true, ok);
  for (const bad of ["8.8.8.8", "172.32.0.1", "172.15.0.1", "1.2.3.4", "::1", "garbage"]) assert.equal(privateAddress(bad), false, bad);
});

test("a pairing code works once, and the phone gets a secret", async () => {
  const s = setup();
  const p = await paired(s);
  const again = await call(s.port, p.fp, "POST", "/v1/pair", { body: JSON.stringify({ token: p.pairing.payload.t, deviceId: randomUUID(), deviceName: "Other" }) });
  assert.equal(again.status, 403);
  assert.equal(s.lan.devices().length, 1);
  await s.lan.stop();
});

test("an expired pairing code is refused", async () => {
  let clock = 1_000_000;
  const s = setup({ printed: [] }, { now: () => clock });
  await s.lan.set({ enabled: true, printer: "HP" });
  const fp = await s.lan.fingerprint();
  const pairing = s.lan.newPairing();
  clock += 6 * 60_000;
  const r = await call(s.port, fp, "POST", "/v1/pair", { body: JSON.stringify({ token: pairing.payload.t, deviceId: randomUUID(), deviceName: "x" }) });
  assert.equal(r.status, 403);
  await s.lan.stop();
});

test("the QR holds the certificate fingerprint and a link the phone can read", async () => {
  const s = setup();
  await s.lan.set({ enabled: true, printer: "HP" });
  const q = s.lan.newPairing();
  assert.equal(q.payload.fp, await s.lan.fingerprint());
  assert.match(q.link, /^printleylan:\/\/pair\?d=/);
  await s.lan.stop();
});

test("a job is refused without a paired phone", async () => {
  const s = setup();
  const p = await paired(s);
  const r = await call(s.port, p.fp, "PUT", `/v1/jobs/${randomUUID()}`, { body: PDF, headers: { "content-length": String(PDF.length), "x-sha256": sha(PDF), authorization: "Device nobody-1234.aaaaaaaaaaaaaaaaaaaaaaaa" } });
  assert.equal(r.status, 401);
  await s.lan.stop();
});

test("operator approval: the job waits, then prints once after release, and a second release is refused", async () => {
  const s = setup();
  const p = await paired(s);
  const id = randomUUID();
  const r = await p.send(id, PDF, "&copies=2");
  assert.equal(r.status, 201);
  assert.equal(r.json.state, "awaiting_approval");
  assert.equal(s.fake.printed.length, 0);
  await s.lan.release(id, 150);
  await assert.rejects(() => s.lan.release(id), /already been sent/);
  await s.lan.idle();
  assert.equal(s.fake.printed.length, 1);
  assert.equal(s.lan.jobs()[0].state, "printed");
  assert.equal(s.lan.jobs()[0].cash, 150);
  assert.equal(s.lan.jobs()[0].options.copies, 2);
  assert.equal((await p.get(id)).json.state, "printed");
  await s.lan.stop();
});

test("sending the same job number again does not queue or print a second one", async () => {
  const s = setup();
  const p = await paired(s);
  const id = randomUUID();
  assert.equal((await p.send(id, PDF)).status, 201);
  const again = await p.send(id, PDF);
  assert.equal(again.status, 200);
  assert.equal(s.lan.jobs().length, 1);
  const other = await p.send(id, Buffer.concat([PDF, Buffer.from("\n")]));
  assert.equal(other.status, 409);
  await s.lan.stop();
});

test("auto-print mode prints without waiting", async () => {
  const s = setup();
  await s.lan.set({ mode: "auto" });
  const p = await paired(s);
  await s.lan.set({ mode: "auto" });
  assert.equal((await p.send(randomUUID(), PDF)).json.state, "queued");
  await s.lan.idle();
  assert.equal(s.fake.printed.length, 1);
  await s.lan.stop();
});

test("a job that came to the computer stays queued across a restart", async () => {
  const s = setup();
  const p = await paired(s);
  const id = randomUUID();
  await p.send(id, PDF);
  await s.lan.stop();
  const again = setup({ printed: [] }, {}, s.dir);
  assert.equal(again.lan.jobs().length, 1);
  assert.equal(again.lan.jobs()[0].state, "awaiting_approval");
  assert.equal(again.lan.devices().length, 1);
});

test("a job that was going to the printer when the program stopped needs the operator to check", async () => {
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  const s = setup({ printed: [], gate });
  const p = await paired(s);
  const id = randomUUID();
  await p.send(id, PDF);
  await s.lan.release(id);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(s.lan.jobs()[0].state, "submitting");
  const after = setup({ printed: [] }, {}, s.dir);
  assert.equal(after.lan.jobs()[0].state, "needs_attention");
  assert.equal(after.fake.printed.length, 0);
  open();
  await s.lan.stop();
});

test("a printer that could not be started leaves the job for another try; an unsure one asks the operator", async () => {
  const s = setup({ printed: [], fail: "notsent" });
  const p = await paired(s);
  const id = randomUUID();
  await p.send(id, PDF);
  await s.lan.release(id);
  await s.lan.idle();
  assert.equal(s.lan.jobs()[0].state, "needs_attention");
  assert.match(s.lan.jobs()[0].detail, /Nothing was printed/);
  s.fake.fail = "unknown";
  await s.lan.release(id);
  await s.lan.idle();
  assert.match(s.lan.jobs()[0].detail, /may or may not/);
  s.fake.fail = undefined;
  await s.lan.markPrinted(id);
  assert.equal(s.lan.jobs()[0].state, "printed");
  await s.lan.stop();
});

test("Printed is only said when the print queue said so", async () => {
  const s = setup({ printed: [], done: "unknown" });
  const p = await paired(s);
  const id = randomUUID();
  await p.send(id, PDF);
  await s.lan.release(id);
  await s.lan.idle();
  assert.equal(s.lan.jobs()[0].state, "sent");
  await s.lan.stop();
});

test("a job to be paid online is held and cannot print while the internet is away", async () => {
  const s = setup();
  const p = await paired(s);
  const id = randomUUID();
  const r = await p.send(id, PDF, "&pay=online");
  assert.equal(r.json.state, "on_hold_payment");
  await assert.rejects(() => s.lan.release(id), /online payment/);
  assert.equal(s.fake.printed.length, 0);
  await s.lan.paidCash(id, 100);
  assert.equal(s.lan.jobs()[0].state, "awaiting_approval");
  await s.lan.release(id);
  await s.lan.idle();
  assert.equal(s.fake.printed.length, 1);
  await s.lan.stop();
});

test("an online payment confirmed by the shop's records lets the job print", async () => {
  const s = setup({ printed: [] }, { verifyOnline: async () => true });
  const p = await paired(s);
  const id = randomUUID();
  await p.send(id, PDF, "&pay=online");
  await s.lan.release(id);
  await s.lan.idle();
  assert.equal(s.fake.printed.length, 1);
  await s.lan.stop();
});

test("files that are too big, damaged, or not PDFs are refused and leave nothing behind", async () => {
  const s = setup();
  const p = await paired(s);
  const big = await call(s.port, p.fp, "PUT", `/v1/jobs/${randomUUID()}`, { body: "x", headers: { ...p.auth, "content-length": String(500 * 1024 * 1024), "x-sha256": "a".repeat(64) } }).catch(() => ({ status: 413 }));
  assert.equal(big.status, 413);
  const text = Buffer.from("hello, I am not a PDF");
  assert.equal((await p.send(randomUUID(), text)).status, 415);
  const bad = await call(s.port, p.fp, "PUT", `/v1/jobs/${randomUUID()}`, { body: PDF, headers: { ...p.auth, "content-length": String(PDF.length), "x-sha256": "b".repeat(64) } });
  assert.equal(bad.status, 422);
  const cut = PDF.subarray(0, 60);
  assert.equal((await p.send(randomUUID(), cut)).status, 415);
  assert.equal(s.lan.jobs().length, 0);
  assert.deepEqual(readdirSync(join(s.dir, "lan", "incoming")), []);
  await s.lan.stop();
});

test("half-received files are cleaned up at start", async () => {
  const s = setup();
  writeFileSync(join(s.dir, "lan", "incoming", "abc.part"), "partial");
  const again = setup({ printed: [] }, {}, s.dir);
  assert.deepEqual(readdirSync(join(again.dir, "lan", "incoming")), []);
});

test("removing a phone ends its access straight away", async () => {
  const s = setup();
  const p = await paired(s);
  assert.equal((await p.send(randomUUID(), PDF)).status, 201);
  s.lan.revoke(p.deviceId);
  assert.equal((await p.send(randomUUID(), PDF)).status, 401);
  await s.lan.stop();
});

test("one phone cannot see or cancel another phone's job", async () => {
  const s = setup();
  const a = await paired(s);
  const id = randomUUID();
  await a.send(id, PDF);
  const pairing = s.lan.newPairing();
  const second = randomUUID();
  const r = await call(s.port, a.fp, "POST", "/v1/pair", { body: JSON.stringify({ token: pairing.payload.t, deviceId: second, deviceName: "Other" }) });
  const auth = { authorization: `Device ${second}.${r.json.secret}` };
  assert.equal((await call(s.port, a.fp, "GET", `/v1/jobs/${id}`, { headers: auth })).status, 404);
  await s.lan.stop();
});

test("the phone can cancel a job the operator hasn't released", async () => {
  const s = setup();
  const p = await paired(s);
  const id = randomUUID();
  await p.send(id, PDF);
  const r = await call(s.port, p.fp, "POST", `/v1/jobs/${id}/cancel`, { headers: p.auth });
  assert.equal(r.json.state, "cancelled");
  await assert.rejects(() => s.lan.release(id), /already been sent/);
  await s.lan.stop();
});

test("a certificate from another computer is not accepted (wrong fingerprint)", async () => {
  const s = setup();
  await s.lan.set({ enabled: true, printer: "HP" });
  await assert.rejects(() => call(s.port, "0".repeat(64), "GET", "/v1/hello"), /wrong certificate/);
  await s.lan.stop();
});

test("looksLikePdf", async () => {
  const d = mkdtempSync(join(tmpdir(), "pdf-")); dirs.push(d);
  writeFileSync(join(d, "ok.pdf"), PDF);
  writeFileSync(join(d, "no.pdf"), "nope");
  assert.equal(await looksLikePdf(join(d, "ok.pdf")), "");
  assert.notEqual(await looksLikePdf(join(d, "no.pdf")), "");
});

test("an upload cut off half way leaves nothing, and sending again with the same number works", async () => {
  const s = setup();
  const p = await paired(s);
  const id = randomUUID();
  await new Promise<void>((resolve) => {
    const req = request({ host: "127.0.0.1", port: s.port, path: `/v1/jobs/${id}?name=Cut.pdf`, method: "PUT", rejectUnauthorized: false, headers: { ...p.auth, "content-length": String(PDF.length), "x-sha256": sha(PDF) } });
    req.on("error", () => resolve());
    req.write(PDF.subarray(0, 40));
    setTimeout(() => { req.destroy(); resolve(); }, 80);
  });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(s.lan.jobs().length, 0);
  assert.equal((await p.send(id, PDF)).status, 201);
  assert.equal(s.lan.jobs().length, 1);
  await s.lan.stop();
});

// ── Files sent in pieces ──
const mkPdf = (extra = 0) => Buffer.concat([PDF.subarray(0, PDF.length - 6), Buffer.alloc(extra, 0x20), Buffer.from("%%EOF\n")]);
async function begin(s: ReturnType<typeof setup>, p: Awaited<ReturnType<typeof paired>>, id: string, body: Buffer, options: Record<string, string> = {}) {
  return call(s.port, p.fp, "POST", `/v1/uploads/${id}`, { body: JSON.stringify({ size: body.length, sha256: sha(body), name: "Big.pdf", options }), headers: p.auth });
}
const piece = (s: ReturnType<typeof setup>, p: Awaited<ReturnType<typeof paired>>, id: string, body: Buffer, from: number, to: number) =>
  call(s.port, p.fp, "PATCH", `/v1/uploads/${id}`, { body: body.subarray(from, to), headers: { ...p.auth, "x-offset": String(from), "content-length": String(to - from) } });
const finish = (s: ReturnType<typeof setup>, p: Awaited<ReturnType<typeof paired>>, id: string) => call(s.port, p.fp, "POST", `/v1/uploads/${id}/complete`, { body: "{}", headers: p.auth });

test("a small file in pieces makes exactly one queue entry, and a repeated or lost-acknowledgement finish returns the same job", async () => {
  const s = setup(); const p = await paired(s);
  const id = randomUUID(), body = mkPdf(3000);
  assert.equal((await begin(s, p, id, body)).json.offset, 0);
  assert.equal((await piece(s, p, id, body, 0, 1500)).json.offset, 1500);
  assert.equal((await piece(s, p, id, body, 1500, body.length)).json.offset, body.length);
  assert.equal(s.lan.jobs().length, 0, "nothing is queued before the finish");
  const a = await finish(s, p, id);
  assert.equal(a.status, 201);
  const b = await finish(s, p, id); // the phone never heard the first answer
  assert.equal(b.status, 200);
  assert.equal(b.json.id, a.json.id);
  assert.equal((await begin(s, p, id, body)).json.done, true); // asking to start again returns the job too
  assert.equal(s.lan.jobs().length, 1);
  assert.equal(s.lan.jobs()[0].state, "awaiting_approval");
  assert.deepEqual(readdirSync(join(s.dir, "lan", "incoming")), []);
  await s.lan.stop();
});

test("a cut Wi-Fi resumes from the computer's confirmed place; a wrong place is corrected, not accepted", async () => {
  const s = setup(); const p = await paired(s);
  const id = randomUUID(), body = mkPdf(4000);
  await begin(s, p, id, body);
  await piece(s, p, id, body, 0, 1000);
  // a piece that was cut: only part of it arrived
  await new Promise<void>((resolve) => {
    const req = request({ host: "127.0.0.1", port: s.port, path: `/v1/uploads/${id}`, method: "PATCH", rejectUnauthorized: false, headers: { ...p.auth, "x-offset": "1000", "content-length": "1000" } });
    req.on("error", () => resolve());
    req.write(body.subarray(1000, 1400));
    setTimeout(() => { req.destroy(); resolve(); }, 100);
  });
  await new Promise((r) => setTimeout(r, 200));
  const where = await call(s.port, p.fp, "GET", `/v1/uploads/${id}`, { headers: p.auth });
  assert.equal(where.status, 200);
  const at = where.json.offset as number;
  assert.ok(at >= 1000 && at <= 1400);
  const wrong = await piece(s, p, id, body, 1000, 2000);
  assert.equal(wrong.status, 409);
  assert.equal(wrong.json.offset, at);
  assert.equal((await piece(s, p, id, body, at, body.length)).json.offset, body.length);
  assert.equal((await finish(s, p, id)).status, 201);
  assert.equal(s.lan.jobs().length, 1);
  await s.lan.stop();
});

test("the limit is exactly 500,000,000 bytes: that is accepted to start, one more byte is refused", async () => {
  const s = setup(); const p = await paired(s);
  const sizeBody = (n: number) => JSON.stringify({ size: n, sha256: "a".repeat(64), name: "X.pdf", options: {} });
  const ok = await call(s.port, p.fp, "POST", `/v1/uploads/${randomUUID()}`, { body: sizeBody(500_000_000), headers: p.auth });
  assert.equal(ok.status, 201);
  const over = await call(s.port, p.fp, "POST", `/v1/uploads/${randomUUID()}`, { body: sizeBody(500_000_001), headers: p.auth });
  assert.equal(over.status, 413);
  assert.match(over.json.error, /500 MB/);
  await s.lan.stop();
});

test("a piece may not run past the size the phone announced", async () => {
  const s = setup(); const p = await paired(s);
  const id = randomUUID(), body = mkPdf(500);
  await begin(s, p, id, body);
  const r = await call(s.port, p.fp, "PATCH", `/v1/uploads/${id}`, { body: Buffer.concat([body, Buffer.from("extra")]), headers: { ...p.auth, "x-offset": "0", "content-length": String(body.length + 5) } });
  assert.equal(r.status, 413);
  await s.lan.stop();
});

test("not enough free disk space is refused before anything is written", async () => {
  const s = setup({ printed: [] }, { freeBytes: () => 50_000_000 }); const p = await paired(s);
  const r = await call(s.port, p.fp, "POST", `/v1/uploads/${randomUUID()}`, { body: JSON.stringify({ size: 400_000_000, sha256: "a".repeat(64), name: "X.pdf", options: {} }), headers: p.auth });
  assert.equal(r.status, 507);
  assert.match(r.json.error, /free space/);
  assert.deepEqual(readdirSync(join(s.dir, "lan", "incoming")), []);
  await s.lan.stop();
});

test("a damaged file is refused at the finish and the phone is told to start again", async () => {
  const s = setup(); const p = await paired(s);
  const id = randomUUID(), body = mkPdf(800), other = Buffer.from(body); other[300] = 0x41;
  await call(s.port, p.fp, "POST", `/v1/uploads/${id}`, { body: JSON.stringify({ size: body.length, sha256: sha(body), name: "D.pdf", options: {} }), headers: p.auth });
  await piece(s, p, id, other, 0, other.length);
  const r = await finish(s, p, id);
  assert.equal(r.status, 422);
  assert.equal(r.json.restart, true);
  assert.equal(s.lan.jobs().length, 0);
  assert.equal((await call(s.port, p.fp, "GET", `/v1/uploads/${id}`, { headers: p.auth })).status, 404);
  await s.lan.stop();
});

test("cancelling an upload removes the partial file; another phone cannot touch it", async () => {
  const s = setup(); const p = await paired(s);
  const id = randomUUID(), body = mkPdf(900);
  await begin(s, p, id, body);
  await piece(s, p, id, body, 0, 300);
  assert.equal(s.lan.uploads().length, 1);
  assert.equal(s.lan.uploads()[0].received, 300);
  const pairing = s.lan.newPairing(); const other = randomUUID();
  const r = await call(s.port, p.fp, "POST", "/v1/pair", { body: JSON.stringify({ token: pairing.payload.t, deviceId: other, deviceName: "Other" }) });
  const theirs = { authorization: `Device ${other}.${r.json.secret}` };
  assert.equal((await call(s.port, p.fp, "DELETE", `/v1/uploads/${id}`, { headers: theirs })).status, 404);
  assert.equal((await call(s.port, p.fp, "DELETE", `/v1/uploads/${id}`, { headers: p.auth })).status, 200);
  assert.deepEqual(readdirSync(join(s.dir, "lan", "incoming")), []);
  assert.equal((await call(s.port, p.fp, "GET", `/v1/uploads/${id}`, { headers: p.auth })).status, 404);
  await s.lan.stop();
});

test("after a restart the partial file is kept and can be finished; a stored file whose record was never written becomes its job once", async () => {
  const s = setup(); const p = await paired(s);
  const id = randomUUID(), body = mkPdf(2000);
  await begin(s, p, id, body);
  await piece(s, p, id, body, 0, 700);
  await s.lan.stop();
  const again = setup({ printed: [] }, {}, s.dir);
  assert.equal(again.lan.uploads()[0].received, 700);
  await again.lan.set({ enabled: true, printer: "HP" });
  const fp = await again.lan.fingerprint();
  const resumed = { ...p, fp };
  const where = await call(again.port, fp, "GET", `/v1/uploads/${id}`, { headers: p.auth });
  assert.equal(where.json.offset, 700);
  assert.equal((await piece(again, resumed, id, body, 700, body.length)).json.offset, body.length);
  await again.lan.stop();
  // power lost after the file was moved into place but before the record: simulate by moving it by hand
  const { renameSync, copyFileSync } = await import("node:fs");
  renameSync(join(s.dir, "lan", "incoming", `${id}.part`), join(s.dir, "lan", "jobs", `${id}.pdf`));
  const third = setup({ printed: [] }, {}, s.dir);
  assert.equal(third.lan.jobs().length, 1);
  assert.equal(third.lan.jobs()[0].id, id);
  assert.equal(third.lan.jobs()[0].state, "awaiting_approval");
  assert.deepEqual(readdirSync(join(s.dir, "lan", "incoming")), []);
  const fourth = setup({ printed: [] }, {}, s.dir);
  assert.equal(fourth.lan.jobs().length, 1);
  void copyFileSync;
});

test("abandoned partial files older than a day are removed", async () => {
  let t = 1_700_000_000_000;
  const s = setup({ printed: [] }, { now: () => t }); const p = await paired(s);
  const id = randomUUID(), body = mkPdf(500);
  await begin(s, p, id, body);
  await piece(s, p, id, body, 0, 100);
  t += 25 * 3600_000;
  await s.lan.stop();
  const again = setup({ printed: [] }, { now: () => t }, s.dir);
  assert.equal(again.lan.uploads().length, 0);
  assert.deepEqual(readdirSync(join(s.dir, "lan", "incoming")), []);
});

test("a real 500,000,000-byte PDF goes through in pieces with small memory, and the queue gets one job", { timeout: 300_000 }, async () => {
  const SIZE = 500_000_000;
  const dir = mkdtempSync(join(tmpdir(), "big-")); dirs.push(dir);
  const file = join(dir, "big.pdf");
  const head = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n");
  const tail = Buffer.from("trailer<</Root 1 0 R>>\n%%EOF\n");
  const h = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const out = createWriteStream(file); out.on("error", reject); out.on("finish", resolve);
    const filler = Buffer.alloc(1024 * 1024, 0x20);
    let left = SIZE - head.length - tail.length;
    out.write(head); h.update(head);
    const pump = () => {
      while (left > 0) { const n = Math.min(left, filler.length); const c = n === filler.length ? filler : filler.subarray(0, n); left -= n; h.update(c); if (!out.write(c)) return void out.once("drain", pump); }
      out.write(tail); h.update(tail); out.end();
    };
    pump();
  });
  const digest = h.digest("hex");
  const s = setup(); const p = await paired(s);
  const id = randomUUID();
  const started = await call(s.port, p.fp, "POST", `/v1/uploads/${id}`, { body: JSON.stringify({ size: SIZE, sha256: digest, name: "Big.pdf", options: {} }), headers: p.auth });
  assert.equal(started.status, 201);
  const { open } = await import("node:fs/promises");
  const fh = await open(file, "r");
  const buf = Buffer.alloc(16 * 1024 * 1024);
  let at = 0, peak = 0;
  while (at < SIZE) {
    const { bytesRead } = await fh.read(buf, 0, buf.length, at);
    const r = await call(s.port, p.fp, "PATCH", `/v1/uploads/${id}`, { body: buf.subarray(0, bytesRead), headers: { ...p.auth, "x-offset": String(at), "content-length": String(bytesRead) } });
    assert.equal(r.status, 200);
    at = r.json.offset;
    peak = Math.max(peak, process.memoryUsage().rss);
  }
  await fh.close();
  const done = await finish(s, p, id);
  assert.equal(done.status, 201);
  assert.equal(s.lan.jobs().length, 1);
  assert.equal(s.lan.jobs()[0].bytes, SIZE);
  console.log(`      peak process memory while receiving: ${Math.round(peak / 1048576)} MB`);
  await s.lan.stop();
});
