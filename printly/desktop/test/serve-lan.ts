/**
 * Starts the real Offline LAN receiver on this computer for the phone app's own tests (mobile/test/lan_upload_test.dart).
 * Prints one READY line with the port, the certificate fingerprint and a pairing token; then answers "count" (how many queue
 * entries there are) and "quit" on standard input.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { lanReceiver } from "../src/lan.ts";

const dir = mkdtempSync(join(tmpdir(), "lan-serve-"));
const port = 49000 + Math.floor(Math.random() * 900);
const lan = lanReceiver({ dir, stationName: "Test counter", port, beaconPort: 0, allowLoopback: true, driver: { async print() {}, async watch() { return "done" as const; } } });
await lan.set({ enabled: true, printer: "HP" });
const fp = await lan.fingerprint();
const pairing = lan.newPairing();
console.log(`READY ${JSON.stringify({ port, fp, token: pairing.payload.t })}`);
createInterface({ input: process.stdin }).on("line", async (line) => {
  if (line.trim() === "count") console.log(`COUNT ${lan.jobs().length} ${lan.uploads().length}`);
  if (line.trim() === "quit") { await lan.stop(); rmSync(dir, { recursive: true, force: true }); process.exit(0); }
});
