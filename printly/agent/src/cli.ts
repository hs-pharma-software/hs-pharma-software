/**
 * node agent/src/cli.ts printers                      what this computer can print to
 * node agent/src/cli.ts pair <server> <code>          connect to a shop
 * node agent/src/cli.ts run                           print jobs until stopped
 * node agent/src/cli.ts test <printer name>           print a test page
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { client, createAgent } from "./agent.ts";
import { protect, sumatraPath, unprotect, windowsDriver } from "./windows.ts";

const dir = process.env.PRINTLY_AGENT_DIR || join(process.env.LOCALAPPDATA || process.cwd(), "PrintLeyAgent");
const configFile = join(dir, "config.json");
const [command, ...args] = process.argv.slice(2);

if (command === "printers") {
  for (const p of await windowsDriver.listPrinters()) {
    console.log(`${p.systemName}  [${p.health}]  ${p.capabilities.colour ? "colour" : "black and white"}${p.capabilities.duplex ? ", both sides" : ""}  ${p.capabilities.paper.join(" ")}`);
  }
  console.log(sumatraPath() ? `PDF renderer: ${sumatraPath()}` : "PDF renderer: SumatraPDF not found (needed before anything can print)");
} else if (command === "pair" && args.length === 2) {
  const [server, code] = args;
  const { token, shop } = await client(server, "").pair(code, hostname());
  mkdirSync(dir, { recursive: true });
  writeFileSync(configFile, JSON.stringify({ server, token: await protect(token) }), { mode: 0o600 });
  console.log(`Connected to ${shop}. Now start it with: run`);
} else if (command === "run") {
  let config: { server: string; token: string };
  try {
    config = JSON.parse(readFileSync(configFile, "utf8"));
  } catch {
    console.error("This computer isn't connected to a shop yet. Use: pair <server> <code>");
    process.exit(1);
  }
  const stop = new AbortController();
  process.on("SIGINT", () => stop.abort());
  process.on("SIGTERM", () => stop.abort());
  const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
  log("PrintLey agent running");
  await createAgent({ api: client(config.server, await unprotect(config.token)), driver: windowsDriver, dir, log }).run(stop.signal);
} else if (command === "test" && args.length) {
  await windowsDriver.testPage(args.join(" "));
  console.log("Test page sent.");
} else {
  console.log("Commands: printers | pair <server> <code> | run | test <printer name>");
  process.exitCode = 1;
}
