import assert from "node:assert/strict";
import { test } from "node:test";
import { baseName, squash } from "../src/font-names.ts";
import { ensureMoreFonts, ensureStarterFonts, findFont, installFont, listFonts, STARTER } from "../src/server/fonts.ts";
import { OFFICE_APPS } from "../src/office.ts";
import { world } from "./helpers.ts";

/** A stand-in for Fontsource: three fonts, with small made-up files. */
function fontsource() {
  const calls: string[] = [];
  const entries: Record<string, any> = {
    carlito: { id: "carlito", family: "Carlito", subsets: ["latin", "cyrillic"], weights: [400, 700], styles: ["normal", "italic"], category: "sans-serif", license: "OFL-1.1" },
    "noto-nastaliq-urdu": { id: "noto-nastaliq-urdu", family: "Noto Nastaliq Urdu", subsets: ["arabic", "latin"], weights: [400, 500, 700], styles: ["normal"], category: "serif", license: "OFL-1.1" },
    poppins: { id: "poppins", family: "Poppins", subsets: ["latin"], weights: [400, 700], styles: ["normal"], category: "sans-serif", license: "OFL-1.1" },
    secret: { id: "secret", family: "Secret Font", subsets: ["latin"], weights: [400], styles: ["normal"], category: "sans-serif", license: "Proprietary" },
  };
  const variants = (e: any) => Object.fromEntries(e.weights.map((w: number) => [String(w), Object.fromEntries(e.styles.map((s: string) => [s, Object.fromEntries(e.subsets.map((u: string) => [u, { url: { woff2: `https://cdn.jsdelivr.net/fontsource/fonts/${e.id}@1/${u}-${w}-${s}.woff2` } }]))]))]));
  const fetcher = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    if (url === "https://api.fontsource.org/v1/fonts") return Response.json(Object.values(entries));
    const one = /v1\/fonts\/([a-z0-9-]+)$/.exec(url)?.[1];
    if (one) return entries[one] ? Response.json({ ...entries[one], variants: variants(entries[one]) }) : new Response("no", { status: 404 });
    if (url.startsWith("https://cdn.jsdelivr.net/")) return new Response(new Uint8Array(300).fill(7));
    return new Response("no", { status: 404 });
  }) as typeof fetch;
  return { fetcher, calls };
}

test("font names inside files are read the way a person would say them", () => {
  assert.equal(baseName("ABCDEF+Calibri-BoldItalic"), "Calibri");
  assert.equal(baseName("OpenSans-Regular"), "Open Sans");
  assert.equal(baseName("TimesNewRomanPS-BoldMT"), "Times New Roman");
  assert.equal(baseName("Arial,Bold"), "Arial");
  assert.equal(squash("Noto Nastaliq Urdu"), "notonastaliqurdu");
});

test("a font is kept once, with its Latin and Arabic files and only the weights we use", async () => {
  const w = await world();
  const { fetcher, calls } = fontsource();
  await installFont(w.db, "noto-nastaliq-urdu", fetcher);
  await installFont(w.db, "noto-nastaliq-urdu", fetcher);
  assert.equal(calls.filter((u) => u.endsWith("/noto-nastaliq-urdu")).length, 1, "the second time nothing is fetched");
  const { fonts } = await listFonts(w.db);
  assert.equal(fonts.length, 1);
  assert.deepEqual(fonts[0].scripts, ["latin", "arabic"].filter((s) => ["arabic", "latin"].includes(s)));
  assert.deepEqual([...new Set(fonts[0].files.map((f) => f.weight))].sort(), [400, 700]);
  const res = await w.call("GET", `/fonts/files/${fonts[0].files[0].id}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "font/woff2");
  assert.match(res.headers.get("cache-control") ?? "", /immutable/);
});

test("a font whose licence doesn't allow a copy is refused, and nothing is kept", async () => {
  const w = await world();
  await assert.rejects(installFont(w.db, "secret", fontsource().fetcher), /licence/);
  assert.equal((await listFonts(w.db)).fonts.length, 0);
});

test("the library lists fonts to anyone, and Calibri finds Carlito", async () => {
  const w = await world();
  const { fetcher } = fontsource();
  await installFont(w.db, "carlito", fetcher, ["Calibri"]);
  const listed = await w.ok("GET", "/fonts");
  assert.equal(listed.fonts[0].family, "Carlito");
  assert.deepEqual(listed.fonts[0].standsFor, ["Calibri"]);
  assert.deepEqual(await findFont(w.db, "ABCDEF+Calibri-Bold", "u1", fetcher), { found: true, id: "carlito" });
});

test("a font a file uses that we don't have is looked up and kept for everyone", async () => {
  const w = await world();
  const { fetcher } = fontsource();
  assert.deepEqual(await findFont(w.db, "Poppins-Regular", "u1", fetcher), { found: true, id: "poppins" });
  assert.equal((await listFonts(w.db)).fonts.map((f) => f.id).join(), "poppins");
  assert.deepEqual(await findFont(w.db, "SomethingUnknown-Regular", "u1", fetcher), { found: false });
  assert.deepEqual(await findFont(w.db, "Secret Font", "u1", fetcher), { found: false }, "a proprietary one is not downloaded");
});

test("the starter set carries on past a font that can't be fetched", async () => {
  const w = await world();
  const { fetcher } = fontsource();
  const lines: string[] = [];
  await ensureStarterFonts(w.db, (l) => lines.push(l), fetcher);
  const have = (await listFonts(w.db)).fonts.map((f) => f.id);
  assert.ok(have.includes("carlito") && have.includes("noto-nastaliq-urdu"));
  assert.ok(STARTER.length > have.length && lines.some((l) => /not found/i.test(l)));
});

test("the wider set adds the listed fonts and every free Arabic-script one, and skips what is missing or kept", async () => {
  const w = await world();
  const { fetcher, calls } = fontsource();
  await installFont(w.db, "poppins", fetcher);
  const lines: string[] = [];
  await ensureMoreFonts(w.db, (l) => lines.push(l), fetcher, ["poppins", "carlito", "not-a-font", "secret"]);
  const have = (await listFonts(w.db)).fonts.map((f) => f.id).sort();
  assert.deepEqual(have, ["carlito", "noto-nastaliq-urdu", "poppins"], "listed + Arabic-script ones; unknown and proprietary skipped");
  assert.equal(calls.filter((u) => u.endsWith("/poppins")).length, 1, "a kept font is not fetched again");
  assert.ok(lines.some((l) => /wider set done, 2 added/.test(l)));
});

test("signed-in shop people can ask for a font; strangers can't", async () => {
  const w = await world();
  assert.equal((await w.call("POST", "/fonts/find", { body: { name: "Poppins" } })).status, 401);
});

test("Super Admin switches Mavin Office on for one shop, and only that shop sees it", async () => {
  const w = await world();
  const make = async (email: string, name: string) => {
    await w.ok("POST", "/auth/signup", { body: { shopName: name, ownerName: "Owner", email, password: "a-long-password-1", phone: "0300 1234567", city: "Lahore", address: "Road 1", planId: "starter", printers: 1 } });
    return (await w.ok("POST", "/auth/login", { body: { email, password: "a-long-password-1", client: "app" } })).token as string;
  };
  const one = await make("one@printly.test", "Shop One");
  const two = await make("two@printly.test", "Shop Two");
  const shops = await w.ok("GET", "/admin/shops", { token: w.admin });
  const id = shops.find((s: any) => s.name === "Shop One").id;
  assert.deepEqual((await w.ok("GET", "/shop/overview", { token: one })).tenant.office_apps, []);
  await assert.rejects(w.ok("POST", `/admin/shops/${id}/office`, { token: one, body: { apps: ["docs"] } }));
  await w.ok("POST", `/admin/shops/${id}/office`, { token: w.admin, body: { apps: ["docs", "sheets", "nonsense"] } });
  assert.deepEqual((await w.ok("GET", "/shop/overview", { token: one })).tenant.office_apps, ["docs", "sheets"]);
  assert.deepEqual((await w.ok("GET", "/shop/overview", { token: two })).tenant.office_apps, []);
  assert.deepEqual((await w.ok("GET", `/admin/shops/${id}`, { token: w.admin })).office_apps, ["docs", "sheets"]);
  assert.equal(OFFICE_APPS.length, 4);
});
