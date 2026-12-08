/** Distributor purchases for the Android app (src/server/appDist.ts). */
import { callerOf, HttpError, jsonError, schemaInfo } from "@/server/db";
import { branchScopeFor } from "@/server/branches";
import { sqlForServer } from "@/server/subSupersApi";
import { distCatalog, distDuty, distDutyEvent, distLinkBarcode, distPurchaseCreate, distPurchasePreview, type DistEnv } from "@/server/appDist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function envOf(req: Request): Promise<DistEnv> {
  const caller = await callerOf(req);
  if (!caller.tenantId) throw new HttpError(403, "This login is not attached to a business.");
  const sql = sqlForServer();
  return { sql, caller, schema: await schemaInfo(), branch: await branchScopeFor(sql, caller, req.headers.get("x-branch")) };
}

export async function GET(req: Request): Promise<Response> {
  try {
    const env = await envOf(req);
    return Response.json(new URL(req.url).searchParams.get("what") === "duty" ? await distDuty(env) : await distCatalog(env));
  } catch (e) {
    return jsonError(e);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const env = await envOf(req);
    const body = (await req.json()) as { action?: string; clientId?: unknown; input?: unknown; productId?: unknown; barcode?: unknown; points?: unknown };
    if (body.action === "preview") return Response.json(await distPurchasePreview(env, body.input));
    if (body.action === "purchase") return Response.json(await distPurchaseCreate(env, body.clientId, body.input));
    if (body.action === "barcode") return Response.json(await distLinkBarcode(env, body.productId, body.barcode));
    if (body.action === "start" || body.action === "stop" || body.action === "points") return Response.json(await distDutyEvent(env, body.action, body.points));
    throw new HttpError(400, "Unknown request.");
  } catch (e) {
    return jsonError(e);
  }
}
