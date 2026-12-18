/** One router for every API call: takes a web Request, returns a Response. */
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as customersAdmin from "./customers-admin.ts";
import * as campaigns from "./campaigns.ts";
import * as admin from "./admin.ts";
import * as auth from "./auth.ts";
import { isProduction, limits } from "./config.ts";
import type { Db } from "./db.ts";
import * as documents from "./documents.ts";
import * as fonts from "./fonts.ts";
import * as gateways from "./gateways.ts";
import * as orders from "./orders.ts";
import * as printing from "./printing.ts";
import * as shop from "./shop.ts";
import * as wallet from "./wallet.ts";
import type { Storage } from "./storage.ts";
import { AppError, bad, denied, missing } from "./util.ts";

export interface Deps {
  db: Db;
  storage: Storage;
}

const COOKIE = "printly_session";

interface Ctx extends Deps {
  req: Request;
  url: URL;
  params: string[];
  ip: string;
  header(name: string): string;
  body(): Promise<any>;
  session(): Promise<auth.Session>;
  agent(): Promise<printing.Agent>;
}

type Handler = (c: Ctx) => Promise<unknown>;
const routes: [string, RegExp, Handler][] = [];
function route(method: string, path: string, handler: Handler) {
  routes.push([method, new RegExp(`^${path.replace(/:[a-z]+/g, "([^/]+)")}$`), handler]);
}

const ok = { ok: true };
const pdf = (file: Uint8Array | { stream: ReadableStream<Uint8Array>; size: number }) =>
  new Response(file instanceof Uint8Array ? new Uint8Array(file) : file.stream, {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": "inline", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(file instanceof Uint8Array ? {} : { "Content-Length": String(file.size) }) },
  });

async function readBytes(req: Request, max: number) {
  if (Number(req.headers.get("content-length") ?? 0) > max) throw bad("That file is too big.", "too_big");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of (req.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > max) throw bad("That file is too big.", "too_big");
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** A big upload goes to a file as it arrives, so it is never held in memory. */
async function readToFile(req: Request, max: number) {
  if (Number(req.headers.get("content-length") ?? 0) > max) throw bad("That file is too big.", "too_big");
  const dir = join(process.env.PRINTLY_STORAGE_DIR || join(process.cwd(), "data", "files"), ".incoming");
  await mkdir(dir, { recursive: true });
  const path = join(dir, randomUUID());
  let size = 0;
  const counter = new Transform({
    transform(chunk, _enc, done) {
      size += chunk.length;
      done(size > max ? bad("That file is too big.", "too_big") : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb((req.body ?? new Blob([]).stream()) as never), counter, createWriteStream(path, { mode: 0o600 }));
  } catch (e) {
    await rm(path, { force: true });
    throw e;
  }
  return { path, size };
}

// Customers
route("GET", "/public/plans", (c) => admin.publicPlans(c.db));
// The font library is free-licence fonts: nothing here is private.
route("GET", "/fonts", async (c) => new Response(JSON.stringify(await fonts.listFonts(c.db)), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300" } }));
route("GET", "/fonts/files/:id", (c) => fonts.fontFile(c.db, c.params[0]));
route("POST", "/fonts/find", async (c) => {
  // A signed-in shop person, or a shop's computer.
  let key = "";
  try {
    const s = await c.session();
    if (s.tenantId || s.platformRole) key = s.userId;
  } catch {
    /* not signed in with a browser: try the shop's computer */
  }
  if (!key) key = `agent:${(await c.agent()).id}`;
  return fonts.findFont(c.db, String((await c.body()).name ?? ""), key);
});
route("GET", "/public/shops", (c) => shop.listShops(c.db, c.url.searchParams.get("city") ?? ""));
route("GET", "/public/shops/:slug", (c) => shop.publicShop(c.db, c.params[0]));
route("GET", "/public/shops/:slug/qr/:kind", async (c) => {
  const { mime, bytes } = await shop.qrImage(c.db, c.params[0], c.params[1]);
  const name = `${c.params[1]}-qr.${mime === "image/png" ? "png" : "jpg"}`;
  const disposition = c.url.searchParams.has("download") ? `attachment; filename="${name}"` : "inline";
  return new Response(new Uint8Array(bytes), { headers: { "Content-Type": mime, "Content-Disposition": disposition, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
});
route("POST", "/public/shops/:slug/sessions", (c) => documents.startSession(c.db, c.params[0], c.ip));
route("GET", "/public/documents", (c) => documents.listDocuments(c.db, c.header("x-upload-token")));
route("POST", "/public/documents", async (c) => {
  const token = c.header("x-upload-token");
  await documents.uploadSession(c.db, token); // before reading a large body
  let name = c.header("x-file-name");
  try {
    name = decodeURIComponent(name);
  } catch {
    /* keep it as sent */
  }
  const length = c.req.headers.get("content-length");
  if (length !== null && Number(length) <= limits.maxFileBytes) {
    return documents.addDocument(c.db, c.storage, token, name, await readBytes(c.req, limits.maxFileBytes), c.header("x-product"));
  }
  // Possibly a big PDF: written to disk while it arrives.
  const file = await readToFile(c.req, limits.maxBigPdfBytes);
  try {
    // The length wasn't announced and it turned out small: the ordinary way.
    if (file.size <= limits.maxFileBytes) return await documents.addDocument(c.db, c.storage, token, name, new Uint8Array(await readFile(file.path)), c.header("x-product"));
    return await documents.addBigPdf(c.db, c.storage, token, name, file.path, file.size, c.header("x-product"));
  } finally {
    await rm(file.path, { force: true });
  }
});
route("GET", "/public/documents/:id/preview", async (c) => pdf(await documents.previewDocument(c.db, c.storage, c.header("x-upload-token"), c.params[0])));
route("POST", "/public/documents/:id/shop-print", async (c) => documents.setShopPrints(c.db, c.header("x-upload-token"), c.params[0], (await c.body()).on === true));
route("DELETE", "/public/documents/:id", async (c) => (await documents.removeDocument(c.db, c.storage, c.header("x-upload-token"), c.params[0]), ok));
route("POST", "/public/quote", async (c) => orders.quote(c.db, c.header("x-upload-token"), (await c.body()).items));
route("POST", "/public/orders", async (c) => orders.createOrder(c.db, c.header("x-upload-token"), await c.body(), c.header("x-customer-token")));
route("GET", "/public/order", (c) => orders.track(c.db, c.header("x-tracking-token")));
route("POST", "/public/order/cancel", async (c) => (await orders.cancelOrder(c.db, c.header("x-tracking-token")), ok));
route("POST", "/public/order/transfer", async (c) => (await orders.submitTransfer(c.db, c.header("x-tracking-token"), (await c.body()).reference), ok));
route("POST", "/public/order/problem", async (c) => (await orders.reportProblem(c.db, c.header("x-tracking-token"), (await c.body()).message), ok));
route("POST", "/public/order/pay-online", (c) => orders.startOnline(c.db, c.header("x-tracking-token")));
route("POST", "/webhooks/demo", async (c) => orders.demoWebhook(c.db, Buffer.from(await readBytes(c.req, 10_000)).toString(), c.header("x-signature")));

// Customer accounts and wallet. The app sends its own token; no cookies.
const customer = (c: Ctx) => c.header("x-customer-token");
route("POST", "/customer/signup", async (c) => wallet.signUp(c.db, await c.body(), c.ip));
route("POST", "/customer/login", async (c) => wallet.signIn(c.db, await c.body(), c.ip));
route("POST", "/customer/delete-account", async (c) => (await wallet.deleteAccount(c.db, await c.body(), c.ip), ok));
route("POST", "/customer/logout", async (c) => (await wallet.signOut(c.db, customer(c)), ok));
route("POST", "/customer/password", async (c) => (await wallet.changePassword(c.db, customer(c), await c.body()), ok));
route("GET", "/customer/me", (c) => wallet.me(c.db, customer(c)));
route("GET", "/customer/history", (c) => wallet.history(c.db, customer(c)));
route("POST", "/customer/topups", async (c) => (await wallet.requestTopUp(c.db, customer(c), await c.body()), ok));
route("POST", "/customer/follow/:page", async (c) => (await wallet.claimFollow(c.db, customer(c), c.params[0]), ok));

// Accounts
route("POST", "/auth/signup", async (c) => auth.registerShop(c.db, await c.body(), c.ip));
route("POST", "/auth/login", async (c) => {
  const input = await c.body();
  const { token } = await auth.login(c.db, input, c.ip);
  const me = await auth.sessionFor(c.db, token);
  // The mobile app keeps the token itself; browsers get it only as a cookie scripts can't read.
  if (input.client === "app") return { token, me };
  return Response.json({ me }, {
    headers: { "Set-Cookie": `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${auth.SESSION_HOURS * 3600}${isProduction() ? "; Secure" : ""}` },
  });
});
route("POST", "/auth/forgot", async (c) => auth.requestReset(c.db, await c.body(), c.ip));
route("POST", "/auth/forgot/reset", async (c) => (await auth.completeReset(c.db, await c.body(), c.ip), ok));
route("POST", "/auth/logout", async (c) => {
  await auth.logout(c.db, sessionToken(c.req));
  return Response.json(ok, { headers: { "Set-Cookie": `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` } });
});
route("GET", "/auth/me", (c) => c.session());
route("POST", "/auth/password", async (c) => (await auth.changePassword(c.db, await c.session(), sessionToken(c.req), await c.body()), ok));

// Shop
const branchOf = (c: Ctx) => c.url.searchParams.get("branch") || undefined;
route("GET", "/shop/overview", async (c) => shop.overview(c.db, await c.session(), branchOf(c)));
route("GET", "/shop/queue", async (c) => shop.queue(c.db, await c.session(), branchOf(c)));
route("GET", "/shop/offline-jobs", async (c) => shop.offlineJobs(c.db, await c.session(), branchOf(c)));
route("GET", "/shop/notifications", async (c) => orders.branchNotifications(c.db, await c.session(), branchOf(c)));
route("GET", "/shop/devices", async (c) => shop.listDevices(c.db, await c.session(), branchOf(c)));
route("GET", "/shop/staff", async (c) => shop.listStaff(c.db, await c.session()));
route("POST", "/shop/orders/:id/cash", async (c) => (await orders.confirmCash(c.db, await c.session(), c.params[0], (await c.body()).amountPaisa), ok));
route("POST", "/shop/orders/:id/transfer", async (c) => (await orders.decideTransfer(c.db, await c.session(), c.params[0], (await c.body()).approve === true), ok));
route("POST", "/shop/orders/:id/refund", async (c) => (await orders.refundOrder(c.db, await c.session(), c.params[0], (await c.body()).reason), ok));
route("POST", "/shop/orders/:id/problem/close", async (c) => (await orders.closeProblem(c.db, await c.session(), c.params[0]), ok));
route("POST", "/shop/refunds/:id/complete", async (c) => (await orders.completeRefund(c.db, await c.session(), c.params[0], (await c.body()).reference), ok));
// Only for files the customer asked the shop to print, and only after payment.
route("GET", "/shop/jobs/:id/original", async (c) => {
  const f = await printing.originalForShop(c.db, c.storage, await c.session(), c.params[0]);
  const name = encodeURIComponent(f.fileName).replace(/['()]/g, escape);
  return new Response(new Uint8Array(f.bytes), { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="file.${f.kind}"; filename*=UTF-8''${name}`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
});
route("GET", "/shop/jobs/:id/file", async (c) => pdf(await printing.fileForShop(c.db, c.storage, await c.session(), c.params[0])));
route("GET", "/shop/jobs/:id/source", async (c) => pdf(await printing.sourceForShop(c.db, c.storage, await c.session(), c.params[0])));
route("POST", "/shop/jobs/:id/settings", async (c) => orders.changeJob(c.db, await c.session(), c.params[0], await c.body()));
route("POST", "/shop/jobs/:id/printed", async (c) => (await printing.printedByHand(c.db, c.storage, await c.session(), c.params[0]), ok));
route("POST", "/shop/jobs/:id/resolve", async (c) => (await printing.resolveJob(c.db, c.storage, await c.session(), c.params[0], (await c.body()).decision), ok));
route("POST", "/shop/rates", async (c) => (await shop.saveRates(c.db, await c.session(), await c.body()), ok));
route("POST", "/shop/printing", async (c) => (await shop.savePrintSettings(c.db, await c.session(), await c.body()), ok));
route("POST", "/shop/qr/:kind", async (c) => {
  const s = await c.session();
  return (await shop.saveQr(c.db, s, c.params[0], await readBytes(c.req, 400_000), branchOf(c)), ok);
});
route("POST", "/shop/orders/:id/print", async (c) => (await orders.printNow(c.db, await c.session(), c.params[0]), ok));
route("POST", "/shop/branch", async (c) => (await shop.saveBranch(c.db, await c.session(), await c.body()), ok));
route("POST", "/shop/pairing-code", async (c) => shop.createPairingCode(c.db, await c.session(), (await c.body()).branchId));
route("POST", "/shop/printers/:id", async (c) => (await shop.setPrinter(c.db, await c.session(), c.params[0], await c.body()), ok));
route("POST", "/shop/agents/:id/revoke", async (c) => (await shop.revokeAgent(c.db, await c.session(), c.params[0]), ok));
route("POST", "/shop/staff", async (c) => (await shop.addStaff(c.db, await c.session(), await c.body()), ok));
route("POST", "/shop/staff/:id/remove", async (c) => (await shop.removeStaff(c.db, await c.session(), c.params[0]), ok));

// Platform
route("GET", "/admin/shops", async (c) => admin.listShops(c.db, await c.session()));
route("GET", "/admin/shops/:id", async (c) => admin.getShop(c.db, await c.session(), c.params[0]));
route("POST", "/admin/shops/:id", async (c) => (await admin.editShop(c.db, await c.session(), c.params[0], await c.body()), ok));
route("POST", "/admin/shops/:id/pairing-code", async (c) => admin.createShopPairingCode(c.db, await c.session(), c.params[0]));
route("POST", "/admin/shops/:id/tools", async (c) => (await admin.setShopTools(c.db, await c.session(), c.params[0], await c.body()), ok));
route("POST", "/admin/shops/:id/office", async (c) => (await admin.setShopOffice(c.db, await c.session(), c.params[0], await c.body()), ok));
route("GET", "/admin/fonts", async (c) => admin.fontSearch(c.db, await c.session(), c.url.searchParams.get("q") ?? ""));
route("POST", "/admin/fonts", async (c) => (await admin.fontInstall(c.db, await c.session(), await c.body()), ok));
route("POST", "/admin/fonts/:id/remove", async (c) => (await admin.fontRemove(c.db, await c.session(), c.params[0]), ok));
route("GET", "/admin/health", async (c) => admin.platformHealth(c.db, await c.session()));
route("GET", "/admin/audit", async (c) => admin.auditTrail(c.db, await c.session()));
route("GET", "/admin/recoverable", async (c) => printing.recoverable(c.db, await c.session()));
route("POST", "/admin/jobs/:id/recover", async (c) => (await printing.recoverJob(c.db, await c.session(), c.params[0]), ok));
route("POST", "/admin/shops/:id/decision", async (c) => (await admin.decideShop(c.db, await c.session(), c.params[0], await c.body()), ok));
route("POST", "/admin/invoices/:id/paid", async (c) => (await admin.markInvoicePaid(c.db, await c.session(), c.params[0], (await c.body()).reference), ok));
route("POST", "/admin/plans/:id", async (c) => (await admin.savePlan(c.db, await c.session(), c.params[0], await c.body()), ok));

route("POST", "/admin/customers/reset-password", async (c) => wallet.resetPassword(c.db, await c.session(), await c.body()));
route("GET", "/admin/campaigns", async (c) => campaigns.listCampaigns(c.db, await c.session()));
route("POST", "/admin/campaigns", async (c) => campaigns.saveCampaign(c.db, await c.session(), await c.body()));
route("POST", "/admin/campaigns/:id", async (c) => campaigns.saveCampaign(c.db, await c.session(), await c.body(), c.params[0]));
route("POST", "/admin/shops/:id/premium", async (c) => (await campaigns.setShopPremium(c.db, await c.session(), c.params[0], await c.body()), ok));
route("GET", "/admin/customers", async (c) => customersAdmin.listCustomers(c.db, await c.session(), c.url.searchParams.get("q")));
route("GET", "/admin/customers/:id", async (c) => customersAdmin.getCustomer(c.db, await c.session(), c.params[0]));
route("POST", "/admin/customers/:id", async (c) => (await customersAdmin.editCustomer(c.db, await c.session(), c.params[0], await c.body()), ok));
route("POST", "/admin/customers/:id/premium", async (c) => (await customersAdmin.setPremium(c.db, await c.session(), c.params[0], await c.body()), ok));
route("POST", "/admin/customers/:id/decision", async (c) => (await customersAdmin.decideCustomer(c.db, await c.session(), c.params[0], await c.body()), ok));
route("POST", "/admin/customers/:id/reset-password", async (c) => customersAdmin.resetCustomerPassword(c.db, await c.session(), c.params[0]));
route("POST", "/admin/shops/:id/reset-password", async (c) => customersAdmin.resetShopPassword(c.db, await c.session(), c.params[0], await c.body()));
route("GET", "/admin/wallet", async (c) => wallet.overview(c.db, await c.session()));
route("POST", "/admin/wallet/settings", async (c) => (await wallet.saveSettings(c.db, await c.session(), await c.body()), ok));
route("POST", "/admin/topups/:id/decision", async (c) => (await wallet.decideTopUp(c.db, await c.session(), c.params[0], (await c.body()).approve === true), ok));
route("POST", "/admin/settlements", async (c) => (await wallet.settleShop(c.db, await c.session(), await c.body()), ok));
route("GET", "/admin/gateways", async (c) => gateways.list(c.db, await c.session()));
route("POST", "/admin/gateways/:key", async (c) => (await gateways.save(c.db, await c.session(), c.params[0], await c.body()), ok));

// Print agent
route("POST", "/agent/pair", async (c) => printing.pairAgent(c.db, await c.body(), c.ip));
route("POST", "/agent/heartbeat", async (c) => printing.heartbeat(c.db, await c.agent(), await c.body()));
route("GET", "/agent/settings", async (c) => printing.agentSettings(c.db, await c.agent()));
route("POST", "/agent/settings", async (c) => (await printing.saveAgentSettings(c.db, await c.agent(), await c.body()), ok));
route("POST", "/agent/offline-jobs", async (c) => printing.syncOfflineJobs(c.db, await c.agent(), await c.body()));
route("POST", "/agent/claim", async (c) => ({ job: await printing.claimJob(c.db, await c.agent()) }));
route("POST", "/agent/fonts/find", async (c) => fonts.findFont(c.db, String((await c.body()).name ?? ""), `agent:${(await c.agent()).id}`));
route("POST", "/agent/rotate", async (c) => printing.rotateToken(c.db, await c.agent()));
route("GET", "/agent/jobs/:id/document", async (c) => pdf(await printing.jobDocument(c.db, c.storage, await c.agent(), c.params[0], c.url.searchParams.get("attempt") ?? "")));
route("POST", "/agent/jobs/:id/status", async (c) => (await printing.reportJob(c.db, c.storage, await c.agent(), c.params[0], await c.body()), ok));

route("GET", "/health", async (c) => (await c.db.query("SELECT 1"), ok));

const bearer = (req: Request) => /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? "";
const cookie = (req: Request) => new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.get("cookie") ?? "")?.[1] ?? "";
const sessionToken = (req: Request) => bearer(req) || cookie(req);

/** A cookie is sent by the browser on its own, so a change made with one must come from our own pages. */
function checkOrigin(req: Request) {
  if (req.method === "GET" || bearer(req) || !cookie(req)) return;
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? new URL(req.url).host;
  if (origin && new URL(origin).host !== host) throw denied("Cross-site request blocked.");
}

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, "").replace(/\/+$/, "") || "/";
  try {
    for (const [method, pattern, handler] of routes) {
      const match = req.method === method && pattern.exec(path);
      if (!match) continue;
      if (path.startsWith("/shop/") || path.startsWith("/admin/") || path === "/auth/logout" || path === "/auth/password") checkOrigin(req);
      const ctx: Ctx = {
        ...deps,
        req,
        url,
        params: match.slice(1),
        // Set by the reverse proxy in front of the app (see docs/deployment.md).
        ip: req.headers.get("x-forwarded-for")?.split(",").pop()?.trim() || "local",
        header: (name) => req.headers.get(name) ?? "",
        async body() {
          if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) throw bad("Send JSON.");
          try {
            return JSON.parse(Buffer.from(await readBytes(req, 100_000)).toString() || "{}") ?? {};
          } catch (e) {
            if (e instanceof AppError) throw e;
            throw bad("That request couldn't be read.");
          }
        },
        async session() {
          const s = await auth.sessionFor(deps.db, sessionToken(req));
          if (s.mustChangePassword && path !== "/auth/me" && path !== "/auth/password") throw new AppError(403, "must_change_password", "Set your own password first. Sign in again.");
          return s;
        },
        agent: () => printing.agentFromToken(deps.db, bearer(req)),
      };
      const out = await handler(ctx);
      return out instanceof Response ? out : Response.json(out ?? null, { headers: { "Cache-Control": "no-store" } });
    }
    throw missing("That address");
  } catch (e) {
    if (e instanceof AppError) return Response.json({ error: e.message, code: e.code }, { status: e.status });
    // The message only: request bodies and file names stay out of the log.
    console.error(`[api] ${req.method} ${path.replace(/[0-9a-f-]{36}/g, ":id")}:`, e instanceof Error ? e.message : e);
    return Response.json({ error: "Something went wrong. Please try again.", code: "server_error" }, { status: 500 });
  }
}
