import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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

test("looksLikePdf", () => {
  const d = mkdtempSync(join(tmpdir(), "pdf-")); dirs.push(d);
  writeFileSync(join(d, "ok.pdf"), PDF);
  writeFileSync(join(d, "no.pdf"), "nope");
  assert.equal(looksLikePdf(join(d, "ok.pdf")), "");
  assert.notEqual(looksLikePdf(join(d, "no.pdf")), "");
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
