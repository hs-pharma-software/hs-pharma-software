/**
 * MAVIN on this computer with invented data: `npm run demo`
 * (`npm run demo -- --reset` starts the data again).
 *
 * The server reads a database file in .demo/, has every outside service's
 * setting emptied (so nothing from .env.local is used), may connect to this
 * computer only (local-only.cjs), and runs on its own port with its own build
 * folder, so it never shares a sign-in or compiled code with `npm run dev`.
 */
import { spawn } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dir = join(root, ".demo");
const database = join(dir, "demo.db");
const loginsFile = join(dir, "logins.txt");
const PORT = process.env.DEMO_PORT || "3100";

/** The names (never the values) of the settings the app's code reads. */
function settingNames() {
  const names = new Set();
  const read = (path) => { for (const m of readFileSync(path, "utf8").matchAll(/process\.env(?:\.|\[["'])([A-Z][A-Z0-9_]*)/g)) names.add(m[1]); };
  const walk = (folder) => {
    for (const e of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, e.name);
      if (e.isDirectory()) walk(path);
      else if (/\.(ts|tsx|js|mjs|cjs)$/.test(e.name)) read(path);
    }
  };
  walk(join(root, "src"));
  read(join(root, "next.config.ts"));
  names.delete("NODE_ENV");
  return names;
}

async function prepare() {
  mkdirSync(dir, { recursive: true });
  if (process.argv.includes("--reset")) for (const f of [database, loginsFile]) rmSync(f, { force: true });
  if (!existsSync(database)) {
    const { buildDemoDatabase } = await import("./data.mjs");
    // A new password for this copy of the demo, kept only in .demo/.
    const password = `demo-${randomInt(100000, 999999)}`;
    const made = buildDemoDatabase(database, pathToFileURL(root), password);
    writeFileSync(loginsFile, [
      "MAVIN demo logins (invented data, this computer only)",
      `Password for every login: ${password}`,
      "",
      ...made.logins.map((l) => `${l.business.padEnd(34)} owner: ${l.owner.padEnd(16)}${l.staff ? `limited staff: ${l.staff}` : ""}`),
      "",
    ].join("\n"));
    console.log(`Demo database made (schema version ${made.version}).`);
  }
  const secretFile = join(dir, "session-secret");
  if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString("hex"));
  writeFileSync(join(root, "tsconfig.demo.json"), existsSync(join(root, "tsconfig.demo.json"))
    ? readFileSync(join(root, "tsconfig.demo.json"))
    : JSON.stringify({ extends: "./tsconfig.json" }, null, 2));
  return readFileSync(secretFile, "utf8").trim();
}

export function demoEnvironment(base, secret) {
  const env = { ...base };
  for (const name of Object.keys(env)) if (/^(NEXT_PUBLIC_|TURSO_)/.test(name)) delete env[name];
  // Defined but empty: Next.js then leaves the value in .env.local unused.
  for (const name of settingNames()) env[name] = "";
  const here = `http://localhost:${PORT}`;
  return {
    ...env,
    // Addresses the code needs a value for.
    NEXT_PUBLIC_SITE_HOSTS: "mavin.pk,www.mavin.pk",
    NEXT_PUBLIC_SITE_URL: here,
    NEXT_PUBLIC_APP_URL: here,
    MAVIN_LOCAL_DEMO: "1",
    NEXT_PUBLIC_MAVIN_DEMO: "1",
    NEXT_PUBLIC_DB_MODE: "server",
    TURSO_DATABASE_URL: pathToFileURL(database).href,
    TURSO_AUTH_TOKEN: "local-demo-file",
    SESSION_SECRET: secret,
    NEXT_TELEMETRY_DISABLED: "1",
    NODE_OPTIONS: `--require "${join(root, "scripts", "demo", "local-only.cjs").replace(/\\/g, "/")}" --max-old-space-size=4096`,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const secret = await prepare();
  console.log(`\n${readFileSync(loginsFile, "utf8")}\nOpen http://localhost:${PORT}/dashboard\n`);
  const next = join(root, "node_modules", "next", "dist", "bin", "next");
  // `next dev` rewrites the project's note file for coding assistants: put it back.
  const notes = join(root, "AGENTS.md");
  const original = existsSync(notes) ? readFileSync(notes, "utf8") : null;
  const restore = () => { if (original !== null && (!existsSync(notes) || readFileSync(notes, "utf8") !== original)) writeFileSync(notes, original); };
  if (original !== null) watchFile(notes, { interval: 1000 }, restore);
  const server = spawn(process.execPath, [next, "dev", "--webpack", "--port", PORT, "--hostname", "127.0.0.1"], {
    cwd: root, stdio: "inherit", env: demoEnvironment(process.env, secret),
  });
  server.on("exit", (code) => { unwatchFile(notes); restore(); process.exit(code ?? 0); });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
}
