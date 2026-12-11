/** The database and storage the running web server uses, opened once. */
import type { Deps } from "./api.ts";
import { ensureAdmin } from "./auth.ts";
import { openDb } from "./db.ts";
import { localStorage } from "./storage.ts";
import { startWorkers } from "./workers.ts";

const holder = globalThis as unknown as { printly?: Promise<Deps> };

async function open(): Promise<Deps> {
  const deps = { db: await openDb(), storage: localStorage() };
  const { PRINTLY_ADMIN_EMAIL: email, PRINTLY_ADMIN_PASSWORD: password } = process.env;
  if (email && password && (await ensureAdmin(deps.db, email, password))) console.log("Platform admin account created.");
  // The embedded database can only be opened by one process, so the web server does the workers' job too.
  if (!process.env.DATABASE_URL) startWorkers(deps);
  return deps;
}

export function runtime() {
  holder.printly ??= open().catch((e) => {
    holder.printly = undefined;
    throw e;
  });
  return holder.printly;
}
