/** Background work: Word conversion, and the retention sweep (expiry, refunds due, file deletion). */
import type { Deps } from "./api.ts";
import { convertNext } from "./documents.ts";
import { sweep } from "./printing.ts";

function every(ms: number, name: string, task: () => Promise<unknown>) {
  const loop = async () => {
    try {
      await task();
    } catch (e) {
      console.error(`[${name}]`, e instanceof Error ? e.message : e);
    }
    setTimeout(loop, ms).unref?.();
  };
  setTimeout(loop, ms).unref?.();
}

export function startWorkers({ db, storage }: Deps) {
  every(3000, "convert", async () => {
    while (await convertNext(db, storage));
  });
  every(60_000, "retention", () => sweep(db, storage));
}
