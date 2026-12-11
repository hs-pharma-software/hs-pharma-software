import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import { client, createAgent, journal, NotSent } from "../agent/src/agent.ts";
import type { Driver } from "../agent/src/agent.ts";
import { healthOf, printSettings } from "../agent/src/windows.ts";
import { handle } from "../src/server/api.ts";
import { liveShop, placeOrder, PRINTER, queueOrder, status, world } from "./helpers.ts";
import type { World } from "./helpers.ts";

// The real agent against the real API; only the printer is pretend.
let w: World;
let shop: Awaited<ReturnType<typeof liveShop>>;
before(async () => {
  w = await world();
  shop = await liveShop(w);
});
after(() => w.db.close());

const api = () => client("http://printly.test", shop.agent, ((url: string, init: RequestInit) => handle(new Request(url, init), w)) as typeof fetch);

function fakePrinter(behaviour: { print?: () => Promise<void>; watch?: "done" | "unknown" } = {}) {
  const printed: { pages: number; options: unknown }[] = [];
  const driver: Driver = {
    listPrinters: async () => [PRINTER as any],
    async print(file, _printer, options) {
      await behaviour.print?.();
      const { readFileSync } = await import("node:fs");
      printed.push({ pages: (await PDFDocument.load(readFileSync(file))).getPageCount(), options });
    },
    watch: async () => behaviour.watch ?? "done",
    testPage: async () => {},
  };
  return { driver, printed };
}
const newAgent = (driver: Driver, dir = mkdtempSync(join(tmpdir(), "printly-agent-"))) => ({ dir, agent: createAgent({ api: api(), driver, dir, log: () => {} }) });

async function paidOrder() {
  const order = await placeOrder(w, shop.slug);
  const row = await queueOrder(w, shop.owner, order.collectionCode);
  await w.ok("POST", `/shop/orders/${row.id}/cash`, { token: shop.owner, body: { amountPaisa: 3000 } });
  return order;
}

test("agent prints a paid job once and leaves nothing behind", async () => {
  const order = await paidOrder();
  const fake = fakePrinter();
  const { agent, dir } = newAgent(fake.driver);
  await agent.beat();
  assert.equal(await agent.runOne(), true);
  assert.equal(await agent.runOne(), false);
  assert.equal(fake.printed.length, 1);
  assert.equal(fake.printed[0].pages, 3);
  assert.equal(await status(w, order.tracking), "completed");
  assert.deepEqual(readdirSync(join(dir, "spool")), []);
  assert.deepEqual(journal(dir).entries(), []);
});

test("print program never started: the job is queued to try again", async () => {
  const order = await paidOrder();
  const { agent } = newAgent(fakePrinter({ print: async () => { throw new NotSent("no renderer"); } }).driver);
  await agent.runOne();
  assert.equal(await status(w, order.tracking), "queued");
  await w.db.query("UPDATE print_jobs SET not_before = now() WHERE state='queued'");
  await newAgent(fakePrinter().driver).agent.runOne();
  assert.equal(await status(w, order.tracking), "completed");
});

test("printer fails part way: marked for a person, not retried", async () => {
  const order = await paidOrder();
  const { agent } = newAgent(fakePrinter({ watch: "unknown" }).driver);
  await agent.runOne();
  assert.equal(await status(w, order.tracking), "needs_attention");
  assert.equal(await agent.runOne(), false);
});

async function crashAt(stage: "claimed" | "submitting" | "printed") {
  const order = await paidOrder();
  const job = (await api().claim())!;
  const dir = mkdtempSync(join(tmpdir(), "printly-agent-"));
  if (stage !== "claimed") await api().status(job.jobId, job.attemptId, "submitting");
  journal(dir).set({ jobId: job.jobId, attemptId: job.attemptId, stage });
  const fake = fakePrinter();
  await newAgent(fake.driver, dir).agent.recover();
  assert.equal(fake.printed.length, 0, "recovery never prints");
  return { order, job };
}

test("restart before sending: safe to print again", async () => {
  const { order } = await crashAt("claimed");
  assert.equal(await status(w, order.tracking), "queued");
  await w.db.query("UPDATE print_jobs SET not_before = now() WHERE state='queued'");
  await newAgent(fakePrinter().driver).agent.runOne();
});

test("restart while sending: uncertain, needs a person", async () => {
  const { order, job } = await crashAt("submitting");
  assert.equal(await status(w, order.tracking), "needs_attention");
  await w.ok("POST", `/shop/jobs/${job.jobId}/resolve`, { token: shop.owner, body: { decision: "printed" } });
  assert.equal(await status(w, order.tracking), "completed");
});

test("restart after printing but before reporting: reported, not reprinted", async () => {
  const { order } = await crashAt("printed");
  assert.equal(await status(w, order.tracking), "completed");
});

test("print settings are built only from checked values", () => {
  const base = { paper: "A4", colour: false, duplex: "long", copies: 2, pages: "1-3,5", orientation: "auto", scaling: "fit" } as const;
  assert.equal(printSettings(base), "1-3,5,2x,duplexlong,monochrome,paper=a4,fit");
  assert.throws(() => printSettings({ ...base, pages: "1;calc.exe" }), NotSent);
  assert.throws(() => printSettings({ ...base, paper: "A4 -x" }), NotSent);
  assert.throws(() => printSettings({ ...base, copies: 1.5 }), NotSent);
});

test("Windows printer states are read honestly", () => {
  assert.equal(healthOf("Normal", false), "ready");
  assert.equal(healthOf("Normal", true), "offline");
  assert.equal(healthOf("Error, PendingDeletion", false), "error");
  assert.equal(healthOf("PaperOut", false), "paper_out");
});

test("the agent insists on https", () => {
  assert.throws(() => client("http://printly.example.pk", "t"), /https/);
});
