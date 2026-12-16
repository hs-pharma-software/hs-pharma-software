import { test } from "node:test";
import assert from "node:assert/strict";
import { syncOfflineJobs } from "../src/offline-sync.ts";
import type { LanJob } from "../src/lan.ts";

const job = (id: string, state: LanJob["state"], more: Partial<LanJob> = {}): LanJob => ({ id, device: "d1", deviceName: "Ali's phone", fileName: "secret.pdf", bytes: 10, sha256: "x", options: { copies: 2, colour: false, duplex: "none" } as any, pay: "cash", state, detail: "", at: 5, synced: false, ...more });

test("finished jobs are reported without file names, marked once the server has them, and not sent twice", async () => {
  const jobs = [job("a", "printed", { cash: 50 }), job("b", "receiving"), job("c", "awaiting_approval")];
  const sent: any[] = [];
  const source = { unsynced: () => jobs.filter((j) => !j.synced), markSynced: (ids: string[]) => jobs.forEach((j) => ids.includes(j.id) && (j.synced = true)) };
  const target = { offlineJobs: async (list: any[]) => (sent.push(list), { accepted: list.map((j) => j.id) }) };
  assert.equal(await syncOfflineJobs(source, target), 2);
  assert.deepEqual(sent[0].map((j: any) => j.id), ["a", "c"], "a job still arriving waits");
  assert.equal(JSON.stringify(sent).includes("secret.pdf"), false);
  assert.equal(sent[0][0].cash, 50);
  assert.equal(await syncOfflineJobs(source, target), 0);
  assert.equal(sent.length, 1, "nothing left to say");
});

test("when the internet is down nothing is marked, and the next try sends it again", async () => {
  const jobs = [job("a", "printed")];
  const source = { unsynced: () => jobs.filter((j) => !j.synced), markSynced: (ids: string[]) => jobs.forEach((j) => ids.includes(j.id) && (j.synced = true)) };
  await assert.rejects(syncOfflineJobs(source, { offlineJobs: async () => { throw new Error("offline"); } }));
  assert.equal(jobs[0].synced, false);
  assert.equal(await syncOfflineJobs(source, { offlineJobs: async (l) => ({ accepted: l.map((j: any) => j.id) }) }), 1);
  assert.equal(jobs[0].synced, true);
  // A server that answers with a number we did not send changes nothing.
  const more = [job("z", "printed")];
  const s2 = { unsynced: () => more.filter((j) => !j.synced), markSynced: (ids: string[]) => more.forEach((j) => ids.includes(j.id) && (j.synced = true)) };
  assert.equal(await syncOfflineJobs(s2, { offlineJobs: async () => ({ accepted: ["other"] }) }), 0);
  assert.equal(more[0].synced, false);
});
