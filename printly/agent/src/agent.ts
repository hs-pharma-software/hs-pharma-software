/**
 * The print agent's logic, independent of the operating system.
 * A platform driver does the printing (windows.ts); macOS and Linux would be further drivers.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const VERSION = "0.2.0";

export interface PrinterInfo {
  systemName: string;
  health: "ready" | "offline" | "paper_out" | "jam" | "error" | "unknown";
  /** `auto`: this computer can set paper type, quality and size on the printer itself. */
  capabilities: { colour: boolean; duplex: boolean; paper: string[]; auto?: boolean; photo?: boolean; sizes?: string[] };
}

export interface PrintOptions {
  paper: string;
  colour: boolean;
  duplex: "none" | "long" | "short";
  copies: number;
  pages: string;
  orientation: "auto" | "portrait" | "landscape";
  scaling: "fit" | "actual";
  media?: "plain" | "photo";
  quality?: "normal" | "high";
  finish?: "glossy" | "matte";
  photoSize?: string;
  borderless?: boolean;
}

export interface Driver {
  listPrinters(): Promise<PrinterInfo[]>;
  /** Hands the file to the print system. Throws NotSent if certainly nothing reached it. */
  print(file: string, printer: string, options: PrintOptions): Promise<void>;
  /** Watches the print system's queue: "done" when the job left it without error. */
  watch(file: string, printer: string): Promise<"done" | "unknown">;
  testPage(printer: string): Promise<void>;
}

/** The print command never started, so there can be no paper. */
export class NotSent extends Error {}

type Stage = "claimed" | "submitting" | "submitted" | "printed";
interface Entry {
  jobId: string;
  attemptId: string;
  stage: Stage;
}

/** What this computer was doing, on disk before it does it. Holds ids only. */
export function journal(dir: string) {
  const file = join(dir, "journal.json");
  const read = (): Entry[] => {
    if (!existsSync(file)) return [];
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return [];
    }
  };
  const write = (entries: Entry[]) => {
    mkdirSync(dir, { recursive: true });
    const temp = `${file}.${randomUUID()}`;
    writeFileSync(temp, JSON.stringify(entries));
    renameSync(temp, file); // all or nothing, even if the power goes
  };
  return {
    entries: read,
    set(entry: Entry) {
      write([...read().filter((e) => e.attemptId !== entry.attemptId), entry]);
    },
    clear(attemptId: string) {
      write(read().filter((e) => e.attemptId !== attemptId));
    },
  };
}

export interface ShopSettings {
  shop: string;
  slug: string;
  autoPrint: boolean;
  bwPrinterId: string | null;
  colourPrinterId: string | null;
  printers: { id: string; system_name: string; enabled: boolean; health: string; capabilities: { colour: boolean; duplex: boolean; paper: string[] } }[];
}

export class Refused extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function client(server: string, token: string, fetcher: typeof fetch = fetch) {
  const base = server.replace(/\/+$/, "");
  const url = new URL(base);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname.endsWith(".test");
  if (url.protocol !== "https:" && !local) throw new Error("The server address must start with https://");
  async function request(path: string, body?: unknown) {
    const res = await fetcher(`${base}/api/agent${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Refused(res.status, ((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Server answered ${res.status}`);
    return res;
  }
  return {
    settings: async () => (await request("/settings")).json() as Promise<ShopSettings>,
    saveSettings: async (patch: { bwPrinterId?: string | null; colourPrinterId?: string | null; autoPrint?: boolean }) => void (await request("/settings", patch)),
    pair: async (code: string, name: string) => (await request("/pair", { code, name })).json() as Promise<{ token: string; shop: string }>,
    heartbeat: async (printers: PrinterInfo[]) => (await request("/heartbeat", { version: VERSION, printers })).json() as Promise<{ intervalSeconds: number; enabled: string[]; testPages: string[] }>,
    claim: async () => ((await (await request("/claim", {})).json()) as { job: null | { jobId: string; attemptId: string; printer: string; options: PrintOptions; collectionCode: string } }).job,
    document: async (jobId: string, attemptId: string) => new Uint8Array(await (await request(`/jobs/${jobId}/document?attempt=${attemptId}`)).arrayBuffer()),
    /** Prints taken over the shop's Wi-Fi while the internet was away; returns the ones the server has saved. */
    offlineJobs: async (jobs: unknown[]) => (await request("/offline-jobs", { jobs })).json() as Promise<{ accepted: string[] }>,
    findFont: async (name: string) => (await request("/fonts/find", { name })).json() as Promise<{ found: boolean; id?: string }>,
    status: async (jobId: string, attemptId: string, status: string, detail = "") => void (await request(`/jobs/${jobId}/status`, { attemptId, status, detail })),
  };
}

export type Client = ReturnType<typeof client>;

export function createAgent({ api, driver, dir, log = console.log }: { api: Client; driver: Driver; dir: string; log?: (line: string) => void }) {
  const book = journal(dir);
  const spool = join(dir, "spool");

  /** Reports a final state; keeps the journal entry until the server has it. */
  async function settle(entry: Entry, status: "completed" | "failed" | "uncertain", detail: string) {
    try {
      await api.status(entry.jobId, entry.attemptId, status, detail);
    } catch (e) {
      // 409: the server has already moved on (lease expired, staff decided). Nothing more to say.
      if (!(e instanceof Refused && e.status === 409)) throw e;
    }
    book.clear(entry.attemptId);
  }

  /** After a restart: say what we know about anything that was in progress. */
  async function recover() {
    for (const entry of book.entries()) {
      if (entry.stage === "claimed") await settle(entry, "failed", "The print computer restarted before printing");
      else if (entry.stage === "printed") await settle(entry, "completed", "Printed before the print computer restarted");
      else await settle(entry, "uncertain", "The print computer restarted while printing. Check the printer.");
    }
    clearSpool();
  }

  function clearSpool() {
    if (existsSync(spool)) for (const name of readdirSync(spool)) rmSync(join(spool, name), { force: true });
  }

  /** Prints at most one job. Returns true if there was one. */
  async function runOne(): Promise<boolean> {
    const job = await api.claim();
    if (!job) return false;
    const entry: Entry = { jobId: job.jobId, attemptId: job.attemptId, stage: "claimed" };
    book.set(entry);
    mkdirSync(spool, { recursive: true });
    // Named from our own ids: nothing a customer typed reaches the file system.
    const file = join(spool, `printly-${job.attemptId.replace(/[^0-9a-f-]/gi, "")}.pdf`);
    try {
      try {
        writeFileSync(file, await api.document(job.jobId, job.attemptId), { mode: 0o600 });
        // On disk first, then told to the server, then printed.
        entry.stage = "submitting";
        book.set(entry);
        await api.status(job.jobId, job.attemptId, "submitting");
      } catch (e) {
        log(`Job ${job.collectionCode}: not started (${message(e)})`);
        await settle(entry, "failed", "The file couldn't be fetched");
        return true;
      }
      try {
        await driver.print(file, job.printer, job.options);
      } catch (e) {
        log(`Job ${job.collectionCode}: ${message(e)}`);
        await settle(entry, e instanceof NotSent ? "failed" : "uncertain", message(e).slice(0, 200));
        return true;
      }
      entry.stage = "submitted";
      book.set(entry);
      await api.status(job.jobId, job.attemptId, "submitted", "Sent to the Windows print queue").catch(() => {});
      const result = await driver.watch(file, job.printer);
      if (result === "done") {
        entry.stage = "printed";
        book.set(entry);
        await settle(entry, "completed", "Left the Windows print queue without an error");
        log(`Job ${job.collectionCode}: printed`);
      } else {
        await settle(entry, "uncertain", "The printer didn't finish the job. Check it before printing again.");
        log(`Job ${job.collectionCode}: check the printer`);
      }
      return true;
    } finally {
      rmSync(file, { force: true });
    }
  }

  async function beat() {
    const reply = await api.heartbeat(await driver.listPrinters());
    for (const printer of reply.testPages) await driver.testPage(printer).catch((e) => log(`Test page failed: ${message(e)}`));
    return reply;
  }

  /** Runs until stopped. Waits longer after each failure, up to a minute. */
  async function run(signal: AbortSignal, pollMs = 3000) {
    let recovered = false, failures = 0, nextBeat = 0, interval = 20_000;
    while (!signal.aborted) {
      try {
        if (!recovered) {
          await recover();
          recovered = true;
        }
        if (Date.now() >= nextBeat) {
          interval = (await beat()).intervalSeconds * 1000;
          nextBeat = Date.now() + interval;
        }
        const worked = await runOne();
        failures = 0;
        if (!worked) await sleep(pollMs, signal);
      } catch (e) {
        if (e instanceof Refused && e.status === 401) {
          log("This computer has been disconnected from the shop. Pair it again.");
          return;
        }
        failures++;
        log(`Can't reach the server (${message(e)}). Trying again.`);
        await sleep(Math.min(60_000, 2000 * 2 ** Math.min(failures, 5)), signal);
      }
    }
  }

  return { recover, runOne, beat, run };
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
