import { callerOf, HttpError, jsonError } from "@/server/db";
import { contractorWarranty } from "@/server/productWarranty";
import { sqlForServer } from "@/server/subSupersApi";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  try {
    const caller = await callerOf(req);
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Invalid warranty request.");
    const result = await contractorWarranty(sqlForServer(), caller, req.headers.get("x-branch"), body);
    return Response.json({ result }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (e) {
    return jsonError(e);
  }
}
