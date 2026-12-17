/**
 * Offline LAN printing. A phone running PrintLey sends a PDF straight to this
 * computer over the shop's own Wi-Fi, with no internet: this module is the
 * receiver. It is only reachable from the local network, speaks HTTPS with a
 * certificate the phone pinned when it scanned the pairing QR, and keeps every
 * accepted job on disk before it says "received", so a restart loses nothing.
 *
 * Printing goes through the same Windows driver as cloud printing. A job is
 * never printed twice: a job id can be used once, a job moves from one state to
 * the next only while no other step holds it, and a job that was being handed to
 * the printer when the program stopped is left for the operator to check.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createSocket } from "node:dgram";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from "node:fs";
import { open as openFile } from "node:fs/promises";
import { createServer } from "node:https";
import type { Server } from "node:https";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import type { Driver, PrintOptions } from "../../agent/src/agent.ts";
import { NotSent } from "../../agent/src/agent.ts";
import { makeIdentity } from "./lan-cert.ts";
import type { Identity } from "./lan-cert.ts";

export const LAN_PORT = 47650;
export const BEACON_PORT = 47651;
/** The most one file may weigh over the shop's Wi-Fi: exactly 500,000,000 bytes is accepted, one byte more is not. Cloud and WhatsApp have their own limits. */
export const MAX_BYTES = 500_000_000;
/** The most one piece of a resumable upload may weigh. The phone sends 2 MB pieces, so memory stays small however big the file is. */
export const CHUNK_MAX = 16 * 1024 * 1024;
/** A half-received file that nobody finishes is removed after this long. */
const PARTIAL_HOURS = 24;
/** Free space kept back for Windows and the printer's spool when a file is accepted. */
const SPARE_BYTES = 200_000_000;
const MAX_JOBS = 200;
const PAIR_MINUTES = 5;

export type JobState = "receiving" | "awaiting_approval" | "queued" | "on_hold_payment" | "submitting" | "sent" | "printed" | "needs_attention" | "cancelled" | "rejected";

export interface LanJob {
  id: string;
  device: string;
  deviceName: string;
  fileName: string;
  bytes: number;
  sha256: string;
  options: PrintOptions;
  pay: "cash" | "online";
  state: JobState;
  detail: string;
  at: number;
  /** Rupees the operator recorded as received. */
  cash?: number;
  printer?: string;
  /** Not yet shared with the shop's online records. */
  synced: boolean;
}

interface Device { id: string; name: string; secretHash: string; pairedAt: number; revoked?: boolean }
export interface LanConfig { enabled: boolean; printer: string; mode: "approval" | "auto"; stationId: string; stationName: string; devices: Device[]; sealedKey?: string; cert?: string; fingerprint?: string }

export interface LanEnv {
  dir: string;
  driver: Pick<Driver, "print" | "watch">;
  stationName: string;
  /** Keeps the private key safe on disk (Windows' own protection); the test default does nothing. */
  seal?: (text: string) => Promise<string>;
  unseal?: (text: string) => Promise<string>;
  /** Asks the online records whether a customer's online payment went through. Offline: always no. */
  verifyOnline?: (job: LanJob) => Promise<boolean>;
  port?: number;
  beaconPort?: number;
  /** Tests may reach the receiver from this same computer. */
  allowLoopback?: boolean;
  /** Free bytes on the disk that holds the files; tests set it, otherwise Windows is asked. */
  freeBytes?: () => number;
  log?: (line: string) => void;
  now?: () => number;
}

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const nice = (n: unknown) => String(n ?? "").replace(/[^\p{L}\p{N} ._()-]/gu, "").slice(0, 80);

export function privateAddress(ip: string) {
  const a = ip.replace(/^::ffff:/, "");
  const p = a.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n))) return false;
  return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) || (p[0] === 169 && p[1] === 254);
}

/** The addresses of this computer on private networks, to put in the QR. */
export function lanAddresses() {
  const out: string[] = [];
  for (const list of Object.values(networkInterfaces())) for (const i of list ?? []) if (i.family === "IPv4" && !i.internal && privateAddress(i.address)) out.push(i.address);
  return out;
}

/** Checks a file is a whole PDF: right start, an end marker near the end, and at least one page. It reads in pieces, so a 500 MB file needs no more memory than a small one. */
export async function looksLikePdf(file: string) {
  const size = statSync(file).size;
  const fh = await openFile(file, "r");
  try {
    const head = Buffer.alloc(5);
    await fh.read(head, 0, 5, 0);
    if (head.toString("latin1") !== "%PDF-") return "That isn't a PDF file.";
    const tailLen = Math.min(size, 2048), tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    if (!tail.toString("latin1").includes("%%EOF")) return "The PDF is incomplete.";
    const piece = Buffer.alloc(4 * 1024 * 1024 + 64);
    let at = 0, carry = "";
    while (at < size) {
      const { bytesRead } = await fh.read(piece, 0, 4 * 1024 * 1024, at);
      if (!bytesRead) break;
      const text = carry + piece.subarray(0, bytesRead).toString("latin1");
      if (/\/Type\s*\/Page[^s]/.test(text)) return "";
      carry = text.slice(-64);
      at += bytesRead;
    }
    return "The PDF has no pages.";
  } finally {
    await fh.close();
  }
}

/** The SHA-256 of a file, read in pieces. */
function fileHash(file: string) {
  return new Promise<string>((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(file).on("data", (c) => h.update(c)).on("error", reject).on("end", () => resolve(h.digest("hex")));
  });
}

/** What the phone said about a file it is sending in pieces. Kept beside the partial file until the job is made. */
interface Upload { id: string; device: string; name: string; size: number; sha256: string; query: string; at: number }

export function lanReceiver(env: LanEnv) {
  const now = env.now ?? Date.now;
  const log = env.log ?? (() => {});
  const root = join(env.dir, "lan"), jobsDir = join(root, "jobs"), tmpDir = join(root, "incoming");
  const configFile = join(root, "config.json");
  for (const d of [jobsDir, tmpDir]) mkdirSync(d, { recursive: true });

  let config: LanConfig = { enabled: false, printer: "", mode: "approval", stationId: randomUUID(), stationName: env.stationName, devices: [] };
  try {
    config = { ...config, ...JSON.parse(readFileSync(configFile, "utf8")) };
  } catch {
    /* first run */
  }
  const saveConfig = () => {
    const temp = `${configFile}.${randomUUID()}`;
    writeFileSync(temp, JSON.stringify(config), { mode: 0o600 });
    renameSync(temp, configFile);
  };

  const jobs = new Map<string, LanJob>();
  const jobFile = (id: string) => join(jobsDir, `${id}.json`);
  const pdfFile = (id: string) => join(jobsDir, `${id}.pdf`);
  const saveJob = (job: LanJob) => {
    const temp = `${jobFile(job.id)}.${randomUUID()}`;
    writeFileSync(temp, JSON.stringify(job));
    renameSync(temp, jobFile(job.id)); // all or nothing, even if the power goes
  };
  const change = (job: LanJob, state: JobState, detail = "") => {
    job.state = state; job.detail = detail; job.at = now(); job.synced = false;
    saveJob(job);
  };

  // Start-up: mark any job that was being handed to the printer for the operator to check, and tidy the half-received files.
  const metaFile = (id: string) => join(tmpDir, `${id}.json`);
  const partFile = (id: string) => join(tmpDir, `${id}.part`);
  const saveMeta = (u: Upload) => {
    const temp = `${metaFile(u.id)}.${randomUUID()}`;
    writeFileSync(temp, JSON.stringify(u));
    renameSync(temp, metaFile(u.id));
  };
  const readMeta = (id: string): Upload | null => { try { return JSON.parse(readFileSync(metaFile(id), "utf8")) as Upload; } catch { return null; } };
  const dropUpload = (id: string) => { rmSync(partFile(id), { force: true }); rmSync(metaFile(id), { force: true }); };
  for (const f of readdirSync(jobsDir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const job = JSON.parse(readFileSync(join(jobsDir, f), "utf8")) as LanJob;
      if (!existsSync(pdfFile(job.id))) { rmSync(join(jobsDir, f), { force: true }); continue; }
      if (job.state === "receiving") { rmSync(join(jobsDir, f), { force: true }); rmSync(pdfFile(job.id), { force: true }); continue; }
      if (job.state === "submitting") { job.state = "needs_attention"; job.detail = "The computer stopped while this was going to the printer. Check the printer: if nothing came out, print it again."; job.synced = false; saveJob(job); }
      jobs.set(job.id, job);
    } catch {
      rmSync(join(jobsDir, f), { force: true });
    }
  }
  // A file that was safely stored when the power went, but whose record wasn't written yet, becomes its job now, exactly once.
  const rebuild = (u: Upload) => {
    const q = new URLSearchParams(u.query);
    const pay = q.get("pay") === "online" ? "online" : "cash";
    const state: JobState = pay === "online" ? "on_hold_payment" : config.mode === "auto" ? "queued" : "awaiting_approval";
    return { id: u.id, device: u.device, deviceName: config.devices.find((d) => d.id === u.device)?.name ?? "Phone", fileName: nice(u.name) || "Document.pdf", bytes: u.size, sha256: u.sha256, options: parseOptions(q), pay, state: state === "queued" ? "awaiting_approval" : state, detail: pay === "online" ? "Waiting for the online payment to be confirmed" : "Waiting for the operator", at: now(), synced: false } as LanJob;
  };
  for (const f of readdirSync(tmpDir)) {
    const id = f.replace(/\.(part|json)$/, "");
    if (!/^[0-9a-f-]{36}$/.test(id)) { rmSync(join(tmpDir, f), { force: true }); continue; }
    const meta = readMeta(id);
    if (jobs.has(id)) { dropUpload(id); continue; }
    if (existsSync(pdfFile(id)) && meta) { const made = rebuild(meta); saveJob(made); jobs.set(id, made); dropUpload(id); continue; }
    if (!meta || !existsSync(partFile(id)) || now() - meta.at > PARTIAL_HOURS * 3600_000) dropUpload(id);
  }

  let identity: Identity | null = null;
  async function loadIdentity() {
    if (identity) return identity;
    if (config.sealedKey && config.cert) {
      const key = env.unseal ? await env.unseal(config.sealedKey) : config.sealedKey;
      identity = { key, cert: config.cert, fingerprint: config.fingerprint! };
      return identity;
    }
    identity = makeIdentity(`PrintLey ${config.stationName}`);
    config.sealedKey = env.seal ? await env.seal(identity.key) : identity.key;
    config.cert = identity.cert; config.fingerprint = identity.fingerprint;
    saveConfig();
    return identity;
  }

  // ── One-time pairing codes ──
  const codes = new Map<string, number>();
  let pairFails = 0, pairWindow = 0;
  function newPairing() {
    for (const [t, exp] of codes) if (exp < now()) codes.delete(t);
    const token = randomBytes(24).toString("base64url");
    const expires = now() + PAIR_MINUTES * 60_000;
    codes.set(token, expires);
    const payload = { v: 1, id: config.stationId, n: config.stationName, fp: config.fingerprint ?? "", h: lanAddresses(), p: port(), t: token, e: expires };
    return { link: `printleylan://pair?d=${Buffer.from(JSON.stringify(payload)).toString("base64url")}`, expires, payload };
  }

  const port = () => env.port ?? LAN_PORT;

  // ── Printing ──
  let chain: Promise<unknown> = Promise.resolve();
  const inFlight = new Set<string>();
  const receiving = new Set<string>();
  /** Moves a job to the printer. Only one caller can hold a job at a time. */
  function print(job: LanJob) {
    if (inFlight.has(job.id)) return;
    inFlight.add(job.id);
    chain = chain.then(async () => {
      try {
        const printer = config.printer;
        if (!printer) { change(job, "needs_attention", "No printer is chosen for Offline LAN Printing."); return; }
        job.printer = printer;
        change(job, "submitting", "Sending to the printer");
        try {
          await env.driver.print(pdfFile(job.id), printer, job.options);
        } catch (e) {
          if (e instanceof NotSent) change(job, "needs_attention", `Nothing was printed: ${e.message.slice(0, 160)}`);
          else change(job, "needs_attention", "The printer may or may not have printed this. Check the printer, then print again if nothing came out.");
          return;
        }
        change(job, "sent", "Sent to the printer");
        const result = await env.driver.watch(pdfFile(job.id), printer).catch(() => "unknown" as const);
        // "Printed" only when the print queue itself said the job finished.
        if (result === "done") change(job, "printed", "Printed");
      } finally {
        inFlight.delete(job.id);
      }
    });
  }

  const mutable = (job: LanJob) => ["awaiting_approval", "queued", "on_hold_payment", "needs_attention"].includes(job.state);
  const actions = {
    /** The operator records the cash and releases a job to print. */
    async release(id: string, cash?: number) {
      const job = jobs.get(id);
      if (!job) throw new Error("That job isn't here any more.");
      if (!mutable(job) || inFlight.has(id)) throw new Error("This job has already been sent.");
      if (job.pay === "online" && !(await env.verifyOnline?.(job))) throw new Error("This customer chose to pay online. It can't be printed until the online payment is confirmed, which needs the internet. Choose Customer paid cash if they paid you here.");
      if (!mutable(job) || inFlight.has(id)) throw new Error("This job has already been sent.");
      if (cash !== undefined) { if (!(cash >= 0 && cash < 10_000_000)) throw new Error("That cash amount isn't right."); job.cash = Math.round(cash * 100) / 100; }
      print(job);
    },
    /** A customer who chose online payment pays cash at the counter instead. */
    async paidCash(id: string, cash: number) {
      const job = jobs.get(id);
      if (!job || job.state !== "on_hold_payment") throw new Error("This job isn't waiting for payment.");
      if (!(cash >= 0 && cash < 10_000_000)) throw new Error("That cash amount isn't right.");
      job.pay = "cash"; job.cash = Math.round(cash * 100) / 100;
      change(job, "awaiting_approval", "Cash received");
    },
    async reject(id: string) {
      const job = jobs.get(id);
      if (!job || !mutable(job) || inFlight.has(id)) throw new Error("This job can't be removed now.");
      change(job, "rejected", "Rejected at the counter");
    },
    /** The operator saw the paper come out of a job the computer was unsure about. */
    async markPrinted(id: string) {
      const job = jobs.get(id);
      if (!job || !["needs_attention", "sent"].includes(job.state)) throw new Error("This job can't be marked.");
      change(job, "printed", "Marked as printed by the operator");
    },
  };

  /** Sent and finished jobs older than a month go; the PDF goes with them. */
  function tidy() {
    for (const f of readdirSync(tmpDir)) if (f.endsWith(".json")) { const u = readMeta(f.slice(0, -5)); if (u && !receiving.has(u.id) && now() - Math.max(u.at, existsSync(partFile(u.id)) ? statSync(partFile(u.id)).mtimeMs : 0) > PARTIAL_HOURS * 3600_000) dropUpload(u.id); }
    const cutoff = now() - 30 * 24 * 3600_000;
    for (const job of jobs.values()) if (["printed", "cancelled", "rejected"].includes(job.state) && job.at < cutoff && job.synced) { jobs.delete(job.id); rmSync(jobFile(job.id), { force: true }); rmSync(pdfFile(job.id), { force: true }); }
  }

  // ── The HTTPS receiver ──
  const json = (res: import("node:http").ServerResponse, status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); };
  const view = (j: LanJob) => ({ id: j.id, state: j.state, detail: j.detail, fileName: j.fileName, copies: j.options.copies, pay: j.pay, at: j.at });
  const authed = (req: import("node:http").IncomingMessage) => {
    const [, id, secret] = /^Device ([\w-]{8,64})\.([\w-]{20,80})$/.exec(String(req.headers.authorization ?? "")) ?? [];
    if (!id || !secret) return null;
    const d = config.devices.find((x) => x.id === id && !x.revoked);
    return d && sameHash(d.secretHash, hash(secret)) ? d : null;
  };

  let server: Server | null = null;
  let beacon: ReturnType<typeof createSocket> | null = null;
  let beaconTimer: ReturnType<typeof setInterval> | null = null;

  function parseOptions(q: URLSearchParams): PrintOptions {
    const copies = Number(q.get("copies") ?? 1);
    const duplex = q.get("duplex");
    return {
      paper: ["A4", "A3", "A5", "Letter", "Legal"].includes(q.get("paper") ?? "") ? q.get("paper")! : "A4",
      colour: q.get("colour") === "1",
      duplex: duplex === "long" || duplex === "short" ? duplex : "none",
      copies: Number.isInteger(copies) && copies >= 1 && copies <= 99 ? copies : 1,
      pages: /^\d{1,5}(-\d{1,5})?(,\d{1,5}(-\d{1,5})?)*$/.test(q.get("pages") ?? "") ? q.get("pages")! : "all",
      orientation: "auto",
      scaling: q.get("scale") === "actual" ? "actual" : "fit",
    };
  }

  async function handle(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) {
    const url = new URL(req.url ?? "/", "https://x");
    const path = url.pathname;
    if (req.method === "GET" && path === "/v1/hello") return json(res, 200, { app: "printley-lan", id: config.stationId, name: config.stationName, ready: !!config.printer, mode: config.mode, v: 2, maxBytes: MAX_BYTES, chunkMax: CHUNK_MAX });
    if (req.method === "POST" && path === "/v1/pair") {
      if (now() - pairWindow > 60_000) { pairWindow = now(); pairFails = 0; }
      if (pairFails >= 8) return json(res, 429, { error: "Too many tries. Wait a minute." });
      const body = (await readJson(req)) ?? {};
      const token = String(body.token ?? ""), exp = codes.get(token);
      if (!exp || exp < now()) { pairFails++; return json(res, 403, { error: "This pairing code has expired or was already used. Make a new one on the computer." }); }
      codes.delete(token); // single use
      const deviceId = String(body.deviceId ?? "").replace(/[^\w-]/g, "").slice(0, 64);
      if (deviceId.length < 8) return json(res, 400, { error: "The phone didn't identify itself." });
      const secret = randomBytes(32).toString("base64url");
      config.devices = [...config.devices.filter((d) => d.id !== deviceId), { id: deviceId, name: nice(body.deviceName) || "Phone", secretHash: hash(secret), pairedAt: now() }];
      saveConfig();
      log(`Paired phone: ${nice(body.deviceName)}`);
      return json(res, 200, { secret, stationId: config.stationId, name: config.stationName });
    }
    const device = authed(req);
    if (!device) return json(res, 401, { error: "This phone isn't paired with this computer any more." });
    const up = /^\/v1\/uploads\/([0-9a-f-]{36})(\/complete)?$/.exec(path);
    if (up) return upload(req, res, device, up[1], !!up[2], url);
    const m = /^\/v1\/jobs\/([0-9a-f-]{36})(\/cancel)?$/.exec(path);
    if (!m) return json(res, 404, { error: "Not found" });
    const id = m[1];
    const job = jobs.get(id);
    if (job && job.device !== device.id) return json(res, 404, { error: "Not found" });
    if (req.method === "GET" && !m[2]) return job ? json(res, 200, view(job)) : json(res, 404, { error: "This computer doesn't have that job." });
    if (req.method === "POST" && m[2]) {
      if (!job || !["awaiting_approval", "queued", "on_hold_payment"].includes(job.state) || inFlight.has(id)) return json(res, 409, { error: "This job can't be cancelled now.", ...(job ? view(job) : {}) });
      change(job, "cancelled", "Cancelled from the phone");
      return json(res, 200, view(job));
    }
    if (req.method !== "PUT" || m[2]) return json(res, 405, { error: "Not allowed" });

    // Receiving a job. The same id again returns what the first try made.
    const sha = String(req.headers["x-sha256"] ?? "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha)) return json(res, 400, { error: "The phone didn't send a checksum." });
    if (job) { req.resume(); return job.sha256 === sha ? json(res, 200, view(job)) : json(res, 409, { error: "That job number was used for a different file." }); }
    if (receiving.has(id)) { req.resume(); return json(res, 409, { error: "This job is still arriving. Try again in a moment." }); }
    const size = Number(req.headers["content-length"]);
    if (!Number.isInteger(size) || size <= 0) { req.resume(); return json(res, 411, { error: "The file size wasn't sent." }); }
    if (size > MAX_BYTES) { req.resume(); return json(res, 413, { error: `The file is too big. The limit is ${MAX_BYTES / 1024 / 1024} MB.` }); }
    if ([...jobs.values()].filter((j) => !["printed", "cancelled", "rejected"].includes(j.state)).length >= MAX_JOBS) { req.resume(); return json(res, 503, { error: "The queue on this computer is full." }); }
    receiving.add(id);
    const temp = join(tmpDir, `${id}.part`);
    try {
      const h = createHash("sha256");
      let got = 0, tooBig = false;
      await new Promise<void>((resolve, reject) => {
        const out = createWriteStream(temp);
        req.on("data", (c: Buffer) => { got += c.length; h.update(c); if (got > size || got > MAX_BYTES) { tooBig = true; req.destroy(); } });
        req.on("aborted", () => reject(new Error("aborted")));
        req.on("error", reject);
        out.on("error", reject);
        out.on("finish", resolve);
        req.pipe(out);
      });
      if (tooBig || got !== size) throw Object.assign(new Error("size"), { status: 400 });
      if (h.digest("hex") !== sha) throw Object.assign(new Error("The file arrived damaged. Send it again."), { status: 422 });
      const bad = await looksLikePdf(temp);
      if (bad) throw Object.assign(new Error(bad), { status: 415 });
      const made = makeJob(id, device, String(url.searchParams.get("name") ?? ""), size, sha, url.searchParams, temp);
      log(`Received ${made.fileName} from ${device.name}`);
      if (made.state === "queued") print(made);
      json(res, 201, view(made));
    } catch (e) {
      rmSync(temp, { force: true });
      const status = (e as { status?: number }).status;
      if (!res.headersSent) json(res, status ?? 400, { error: status ? (e as Error).message : "The file didn't arrive completely. Send it again." });
    } finally {
      receiving.delete(id);
    }
  }

  /** Makes the one queue entry for a stored file. */
  function makeJob(id: string, device: Device, name: string, size: number, sha: string, q: URLSearchParams, file: string) {
    const pay = q.get("pay") === "online" ? "online" : "cash";
    const state: JobState = pay === "online" ? "on_hold_payment" : config.mode === "auto" ? "queued" : "awaiting_approval";
    const made: LanJob = { id, device: device.id, deviceName: device.name, fileName: nice(name) || "Document.pdf", bytes: size, sha256: sha, options: parseOptions(q), pay, state, detail: pay === "online" ? "Waiting for the online payment to be confirmed" : state === "queued" ? "Queued on this computer" : "Waiting for the operator", at: now(), synced: false };
    renameSync(file, pdfFile(id)); // the file first, then the record: a record always has its file
    saveJob(made);
    jobs.set(id, made);
    return made;
  }

  /**
   * A file sent in pieces. The phone says how big it is and its checksum (POST), then sends each piece at the
   * offset this computer last confirmed (PATCH), then asks for it to be finished (POST .../complete). Every step
   * can be repeated: after a Wi-Fi cut the phone asks (GET) where to carry on, and a finished file returns the
   * same job however many times "complete" is sent, so there is never a second queue entry.
   */
  async function upload(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse, device: Device, id: string, complete: boolean, url: URL) {
    const drain = () => req.resume();
    const job = jobs.get(id);
    if (job && job.device !== device.id) { drain(); return json(res, 404, { error: "Not found" }); }
    const meta = readMeta(id);
    if (meta && meta.device !== device.id) { drain(); return json(res, 404, { error: "Not found" }); }
    const have = () => { try { return statSync(partFile(id)).size; } catch { return 0; } };

    if (req.method === "GET" && !complete) {
      drain();
      if (job) return json(res, 200, { done: true, ...view(job) });
      if (meta && existsSync(partFile(id))) return json(res, 200, { offset: have(), size: meta.size });
      return json(res, 404, { restart: true, error: "This computer no longer has the part it received." });
    }
    if (req.method === "DELETE" && !complete) {
      drain();
      if (receiving.has(id)) return json(res, 409, { error: "This file is still arriving. Try again in a moment." });
      if (meta) dropUpload(id);
      return json(res, 200, { cancelled: true });
    }

    if (req.method === "POST" && !complete) {
      const body = (await readJson(req)) ?? {};
      if (job) return json(res, String(body.sha256 ?? "").toLowerCase() === job.sha256 ? 200 : 409, String(body.sha256 ?? "").toLowerCase() === job.sha256 ? { done: true, ...view(job) } : { error: "That job number was used for a different file." });
      const size = Number(body.size), sha = String(body.sha256 ?? "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(sha)) return json(res, 400, { error: "The phone didn't send a checksum." });
      if (!Number.isInteger(size) || size <= 0) return json(res, 411, { error: "The file size wasn't sent." });
      if (size > MAX_BYTES) return json(res, 413, { error: `The file is too big. The limit is ${MAX_BYTES / 1_000_000} MB (${MAX_BYTES.toLocaleString("en-US")} bytes).` });
      if (meta) {
        if (meta.sha256 !== sha || meta.size !== size) return json(res, 409, { error: "That job number was used for a different file." });
        return json(res, 200, { offset: have(), size });
      }
      if ([...jobs.values()].filter((j) => !["printed", "cancelled", "rejected"].includes(j.state)).length >= MAX_JOBS) return json(res, 503, { error: "The queue on this computer is full." });
      const q = new URLSearchParams();
      const opts = (body.options && typeof body.options === "object" ? body.options : {}) as Record<string, unknown>;
      for (const k of ["copies", "paper", "colour", "duplex", "pages", "scale", "pay"]) if (opts[k] !== undefined) q.set(k, String(opts[k]));
      // Room for the whole file (what other partial files still need is counted too), plus some spare for Windows.
      let free = Infinity;
      try { if (env.freeBytes) free = env.freeBytes(); else { const f = statfsSync(tmpDir); free = Number(f.bavail) * Number(f.bsize); } } catch { /* unknown: carry on */ }
      let promised = 0;
      for (const f of readdirSync(tmpDir)) if (f.endsWith(".json")) { const o = readMeta(f.slice(0, -5)); if (o) promised += Math.max(0, o.size - (existsSync(partFile(o.id)) ? statSync(partFile(o.id)).size : 0)); }
      if (free < size + promised + SPARE_BYTES) return json(res, 507, { error: `There isn't enough free space on this computer for a ${Math.ceil(size / 1_000_000)} MB file. Free some space and send it again.` });
      writeFileSync(partFile(id), "");
      saveMeta({ id, device: device.id, name: String(body.name ?? ""), size, sha256: sha, query: q.toString(), at: now() });
      return json(res, 201, { offset: 0, size });
    }

    if (job) { drain(); return json(res, complete ? 200 : 409, complete ? { done: true, ...view(job) } : { error: "This file was already received.", done: true, ...view(job) }); }
    if (!meta) { drain(); return json(res, 404, { restart: true, error: "This computer no longer has the part it received." }); }
    if (receiving.has(id)) { drain(); return json(res, 409, { error: "This file is still arriving. Try again in a moment." }); }

    if (req.method === "PATCH" && !complete) {
      const offset = Number(req.headers["x-offset"]), length = Number(req.headers["content-length"]);
      const at = have();
      if (!Number.isInteger(offset) || offset < 0) { drain(); return json(res, 400, { error: "The place in the file wasn't sent." }); }
      if (offset !== at) { drain(); return json(res, 409, { offset: at, error: "The computer is at a different place in the file." }); }
      if (!Number.isInteger(length) || length <= 0) { drain(); return json(res, 411, { error: "The size of this piece wasn't sent." }); }
      if (length > CHUNK_MAX || offset + length > meta.size) { drain(); return json(res, 413, { offset: at, error: "That piece is bigger than the file or the limit." }); }
      receiving.add(id);
      try {
        let got = 0;
        await new Promise<void>((resolve) => {
          const out = createWriteStream(partFile(id), { flags: "a" });
          req.on("data", (c: Buffer) => { got += c.length; if (got > length) req.destroy(); });
          // A cut leaves the bytes that did arrive in place: they are the start of this piece, and the phone asks where to carry on.
          out.on("close", () => resolve());
          out.on("error", () => resolve());
          req.on("error", () => out.end());
          req.on("aborted", () => out.end());
          req.pipe(out);
        });
        const now_ = have();
        if (!res.headersSent && !res.destroyed) json(res, got === length ? 200 : 400, got === length ? { offset: now_, size: meta.size } : { offset: now_, error: "The piece didn't arrive completely." });
      } finally {
        receiving.delete(id);
      }
      return;
    }

    if (req.method === "POST" && complete) {
      drain();
      receiving.add(id);
      try {
        const at = have();
        if (at !== meta.size) return json(res, 409, { offset: at, error: "The file hasn't arrived completely yet." });
        if (await fileHash(partFile(id)) !== meta.sha256) { dropUpload(id); return json(res, 422, { restart: true, error: "The file arrived damaged. Send it again." }); }
        const bad = await looksLikePdf(partFile(id));
        if (bad) { dropUpload(id); return json(res, 415, { error: bad }); }
        if (jobs.has(id)) return json(res, 200, { done: true, ...view(jobs.get(id)!) }); // a second "complete" that overlapped the first
        const made = makeJob(id, device, meta.name, meta.size, meta.sha256, new URLSearchParams(meta.query), partFile(id));
        dropUpload(id);
        log(`Received ${made.fileName} from ${device.name}`);
        if (made.state === "queued") print(made);
        return json(res, 201, { done: true, ...view(made) });
      } finally {
        receiving.delete(id);
      }
    }
    drain();
    return json(res, 405, { error: "Not allowed" });
  }

  function readJson(req: import("node:http").IncomingMessage): Promise<Record<string, unknown> | null> {
    return new Promise((resolve) => {
      let text = "";
      req.on("data", (c: Buffer) => { text += c; if (text.length > 4096) req.destroy(); });
      req.on("end", () => { try { resolve(JSON.parse(text)); } catch { resolve(null); } });
      req.on("error", () => resolve(null));
    });
  }

  async function start() {
    if (server) return;
    const id = await loadIdentity();
    server = createServer({ key: id.key, cert: id.cert, minVersion: "TLSv1.2" }, (req, res) => void handle(req, res).catch(() => { if (!res.headersSent) json(res, 500, { error: "Something went wrong on the computer." }); }));
    // Only machines on this network may even start a conversation.
    const allowed = (from: string | undefined) => privateAddress(from ?? "") || (!!env.allowLoopback && /^(::1|127\.|::ffff:127\.)/.test(from ?? ""));
    server.on("connection", (socket: import("node:net").Socket) => { if (!allowed(socket.remoteAddress)) socket.destroy(); });
    server.requestTimeout = 5 * 60_000;
    server.keepAliveTimeout = 30_000;
    server.headersTimeout = 15_000;
    await new Promise<void>((resolve, reject) => { server!.once("error", reject); server!.listen(port(), "0.0.0.0", resolve); });
    startBeacon();
    log("Offline LAN Printing is on");
  }

  /** Tells phones on the network this computer is here (broadcast; nothing in it is secret). */
  function startBeacon() {
    if (env.beaconPort === 0) return;
    beacon = createSocket({ type: "udp4", reuseAddr: true });
    beacon.on("error", () => {});
    beacon.bind(0, () => {
      try { beacon?.setBroadcast(true); } catch { return; }
      const send = () => {
        const text = Buffer.from(JSON.stringify({ t: "printley-lan", id: config.stationId, n: config.stationName, p: port(), v: 1 }));
        for (const list of Object.values(networkInterfaces())) for (const i of list ?? []) {
          if (i.family !== "IPv4" || i.internal || !privateAddress(i.address)) continue;
          const ip = i.address.split(".").map(Number), mask = i.netmask.split(".").map(Number);
          beacon?.send(text, env.beaconPort ?? BEACON_PORT, ip.map((b, k) => (b | (~mask[k] & 255))).join("."), () => {});
        }
      };
      send();
      beaconTimer = setInterval(send, 3000);
    });
  }

  async function stop() {
    if (beaconTimer) clearInterval(beaconTimer);
    beaconTimer = null;
    try { beacon?.close(); } catch { /* already closed */ }
    beacon = null;
    const s = server;
    server = null;
    if (s) await new Promise<void>((resolve) => { s.closeAllConnections?.(); s.close(() => resolve()); });
  }

  return {
    start, stop, newPairing, tidy, ...actions,
    config: () => config,
    running: () => !!server,
    fingerprint: async () => (await loadIdentity()).fingerprint,
    jobs: () => [...jobs.values()].sort((a, b) => b.at - a.at),
    unsynced: () => [...jobs.values()].filter((j) => !j.synced),
    markSynced(ids: string[]) { for (const id of ids) { const j = jobs.get(id); if (j) { j.synced = true; saveJob(j); } } },
    async set(patch: Partial<Pick<LanConfig, "enabled" | "printer" | "mode">>) {
      if (patch.mode && patch.mode !== "approval" && patch.mode !== "auto") throw new Error("Unknown mode");
      config = { ...config, ...patch };
      saveConfig();
      if (config.enabled) await start(); else await stop();
    },
    revoke(deviceId: string) { config.devices = config.devices.filter((d) => d.id !== deviceId); saveConfig(); },
    devices: () => config.devices.map((d) => ({ id: d.id, name: d.name, pairedAt: d.pairedAt })),
    idle: () => chain,
    /** Files arriving now or waiting to be finished: shown on the computer, apart from the print status. */
    uploads: () => readdirSync(tmpDir).filter((f) => f.endsWith(".json")).map((f) => readMeta(f.slice(0, -5))).filter((u): u is Upload => !!u).map((u) => ({ id: u.id, name: u.name, from: config.devices.find((d) => d.id === u.device)?.name ?? "Phone", size: u.size, received: existsSync(partFile(u.id)) ? statSync(partFile(u.id)).size : 0, live: receiving.has(u.id) })),
  };
}

export type LanReceiver = ReturnType<typeof lanReceiver>;
