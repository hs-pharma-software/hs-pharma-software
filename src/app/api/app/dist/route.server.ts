/** The Android app's distributor screens (src/server/appDist.ts, appDistSales.ts). */
import { callerOf, HttpError, jsonError, schemaInfo } from "@/server/db";
import { branchScopeFor } from "@/server/branches";
import { sqlForServer } from "@/server/subSupersApi";
import { distCatalog, distDuty, distDutyEvent, distLinkBarcode, distPurchaseCreate, distPurchasePreview, type DistEnv } from "@/server/appDist";
import * as sales from "@/server/appDistSales";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function envOf(req: Request): Promise<DistEnv> {
  const caller = await callerOf(req);
  if (!caller.tenantId) throw new HttpError(403, "This login is not attached to a business.");
  const sql = sqlForServer();
  return { sql, caller, schema: await schemaInfo(), branch: await branchScopeFor(sql, caller, req.headers.get("x-branch")) };
}

function read(env: DistEnv, q: URLSearchParams) {
  const p = Object.fromEntries(q);
  switch (p.what) {
    case "duty": return distDuty(env);
    case "sales": return sales.salesCatalog(env);
    case "stock": return sales.salesStock(env, p.id);
    case "docs": return sales.docList(env, p);
    case "doc": return sales.docView(env, p.id);
    case "bookings": return sales.bookingList(env, p);
    case "booking": return sales.bookingView(env, p.id);
    case "check": return sales.bookingCheck(env, p.id);
    case "convert": return sales.convertPreview(env, p.id);
    case "deliveries": return sales.deliveryList(env, p.status);
    default: return distCatalog(env);
  }
}

interface Body {
  action?: string; clientId?: unknown; input?: unknown; productId?: unknown; barcode?: unknown; points?: unknown;
  id?: unknown; step?: unknown; note?: unknown; submit?: unknown;
}

function write(env: DistEnv, b: Body) {
  switch (b.action) {
    case "preview": return distPurchasePreview(env, b.input);
    case "purchase": return distPurchaseCreate(env, b.clientId, b.input);
    case "barcode": return distLinkBarcode(env, b.productId, b.barcode);
    case "start": case "stop": case "points": return distDutyEvent(env, b.action, b.points);
    case "sale-preview": return sales.salePreview(env, b.input);
    case "booking-preview": return sales.bookingPreview(env, b.input);
    case "sale": return sales.saleCreate(env, b.clientId, b.input);
    case "return": return sales.saleReturn(env, b.clientId, b.input);
    case "payment": return sales.salePayment(env, b.clientId, b.input);
    case "booking": return sales.bookingCreate(env, b.clientId, b.input, b.submit);
    case "booking-step": return sales.bookingStep(env, b.id, b.step, b.note);
    case "convert": return sales.bookingConvert(env, b.id, b.input);
    case "delivery": return sales.deliveryStep(env, b.id, b.step);
    default: throw new HttpError(400, "Unknown request.");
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
