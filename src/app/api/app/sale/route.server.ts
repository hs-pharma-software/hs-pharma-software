/** A new sale from the Android app: one atomic, repeat-safe save (src/server/appDocs.ts). */
import { callerOf, clientIp, HttpError, jsonError, runForCaller } from "@/server/db";
import { branchScopeFor } from "@/server/branches";
import { sqlForServer } from "@/server/subSupersApi";
import { createSale, pkToday, requireModule, type Runner } from "@/server/appDocs";
import { businessType } from "@/config/businessTypes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  try {
    const caller = await callerOf(req);
    if (!caller.tenantId) throw new HttpError(403, "This login is not attached to a business.");
    requireModule(caller, "invoices");
    const branch = await branchScopeFor(sqlForServer(), caller, req.headers.get("x-branch"));
    const ip = clientIp(req);
    const run: Runner = (stmts, batch) => runForCaller(caller, stmts, batch, ip, branch);
    const input = await req.json();
    const isContractor = businessType(caller.businessType).id === "contractor";
    const body = { ...input, printWithoutDate: isContractor && input?.printWithoutDate === true };
    // ?preview=1: the totals exactly as saving would work them out; nothing is written.
    if (new URL(req.url).searchParams.get("preview") === "1") return Response.json(await createSale(run, caller.tenantId, body, pkToday(), { preview: true }));
    return Response.json(await createSale(run, caller.tenantId, body));
  } catch (e) {
    return jsonError(e);
  }
}
