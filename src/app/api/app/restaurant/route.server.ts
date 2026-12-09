/** The Android app's restaurant screens (src/server/appRest.ts). */
import { callerOf, HttpError, jsonError, schemaInfo } from "@/server/db";
import { branchScopeFor } from "@/server/branches";
import { sqlForServer } from "@/server/subSupersApi";
import * as app from "@/server/appRest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A paid bill is sent to PRA before the answer; PRA can take ~40 s.
export const maxDuration = 60;

async function envOf(req: Request): Promise<app.RestEnv> {
  const caller = await callerOf(req);
  if (!caller.tenantId) throw new HttpError(403, "This login is not attached to a business.");
  const sql = sqlForServer();
  return { sql, caller, schema: await schemaInfo(), branch: await branchScopeFor(sql, caller, req.headers.get("x-branch")) };
}

function read(env: app.RestEnv, q: URLSearchParams) {
  const p = Object.fromEntries(q);
  switch (p.what) {
    case "menu": return app.menu(env);
    case "order": return app.order(env, p.id);
    case "kitchen": return app.kitchen(env);
    case "invoices": return app.invoices(env, p);
    case "receipt": return app.receipt(env, p.id);
    default: return app.floor(env);
  }
}

type Body = Record<string, unknown> & { action?: string };

function write(env: app.RestEnv, b: Body) {
  switch (b.action) {
    case "save": return app.saveOrder(env, b.input);
    case "bill-preview": return app.billPreview(env, b.input);
    case "pay": return app.pay(env, b.input);
    case "refund": return app.refund(env, b.clientId, b.input);
    default: return app.change(env, String(b.action ?? ""), b as app.Change);
  }
}

export async function GET(req: Request): Promise<Response> {
  try {
    return Response.json(await read(await envOf(req), new URL(req.url).searchParams));
  } catch (e) {
    return jsonError(e);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const env = await envOf(req);
    return Response.json(await write(env, (await req.json()) as Body));
  } catch (e) {
    return jsonError(e);
  }
}
