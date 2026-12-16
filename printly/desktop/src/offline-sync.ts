import type { LanJob } from "./lan.ts";

/** What the shop computer needs from the receiver and from the server for this. */
export interface SyncSource {
  unsynced(): LanJob[];
  markSynced(ids: string[]): void;
}
export interface SyncTarget {
  offlineJobs(jobs: unknown[]): Promise<{ accepted: string[] }>;
}

/**
 * Tells the shop's online records about prints taken over the shop's Wi-Fi.
 * Only the record goes: no file, and no file name. A job that is still arriving waits.
 * Whatever the server saved is marked, so it is not sent again; a failure leaves everything to try later.
 */
export async function syncOfflineJobs(source: SyncSource, target: SyncTarget): Promise<number> {
  const jobs = source.unsynced().filter((j) => j.state !== "receiving").slice(0, 100);
  if (!jobs.length) return 0;
  const { accepted } = await target.offlineJobs(
    jobs.map((j) => ({ id: j.id, device: j.deviceName, bytes: j.bytes, copies: j.options.copies, colour: j.options.colour, duplex: j.options.duplex, pay: j.pay, state: j.state, cash: j.cash, at: j.at })),
  );
  const sent = new Set(jobs.map((j) => j.id));
  const saved = accepted.filter((id) => sent.has(id));
  source.markSynced(saved);
  return saved.length;
}
