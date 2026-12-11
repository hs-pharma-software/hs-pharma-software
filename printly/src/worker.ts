/** Production: `node src/worker.ts`, next to the web server, sharing DATABASE_URL and the file store. */
import { openDb } from "./server/db.ts";
import { localStorage } from "./server/storage.ts";
import { startWorkers } from "./server/workers.ts";

if (!process.env.DATABASE_URL) throw new Error("The separate worker needs DATABASE_URL.");
startWorkers({ db: await openDb(), storage: localStorage() });
console.log("PrintLey worker running");
// The worker's timers don't hold the process open on their own.
setInterval(() => {}, 60_000);
