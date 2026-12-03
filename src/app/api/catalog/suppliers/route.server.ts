/** Super Admin > Supplier Directory: licensed distributors by district, the districts given to a pharmacy,
 * and the suppliers businesses add themselves (src/server/supplierDirectory.ts). Super Admin only. */
import { callerOf, jsonError } from "@/server/db";
import { sqlForServer } from "@/server/subSupersApi";
import { supplierDirectoryAction } from "@/server/supplierDirectory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A big district (Lahore: 1,200) is copied into a business's list in a few writes.
export const maxDuration = 60;

export async function POST(req: Request): Promise<Response> {
  try {
    const caller = await callerOf(req);
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return Response.json({ result: (await supplierDirectoryAction(sqlForServer(), caller, body)) ?? null }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}
