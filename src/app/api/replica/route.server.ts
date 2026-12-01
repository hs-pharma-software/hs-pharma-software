/** The desktop app's local copy (src/server/replica.ts): the tables a login
 * may copy, one page of the first copy, and the rows changed since. Read as
 * the signed-in login, through the same rules as /api/db. */
import { callerOf, jsonError, schemaInfo, HttpError } from "@/server/db";
import { branchScopeFor } from "@/server/branches";
import { sqlForServer } from "@/server/subSupersApi";
import { replicaChanges, replicaPage, replicaTables } from "@/server/replica";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  try {
    const caller = await callerOf(req);
    const body = (await req.json()) as { action?: unknown; table?: unknown; after?: unknown; since?: unknown; shared?: unknown; sharedSince?: unknown };
    const sql = sqlForServer();
    const branch = await branchScopeFor(sql, caller, req.headers.get("x-branch"));
    const info = await schemaInfo();
    // Whose answer this is: the app keeps one login's rows out of another's copy.
    const answer = (result: unknown) => Response.json({ result, userId: caller.userId });
    switch (body.action) {
      case "tables": return answer(await replicaTables(sql, caller, info, branch));
      case "page": return answer(await replicaPage(sql, caller, info, branch, body.table, body.after));
      // The tables this login may copy are worked out only when there are changes to sort (most checks have none).
      case "changes": return answer(await replicaChanges(sql, caller, info, branch, body.since, async () => new Set((await replicaTables(sql, caller, info, branch)).tables), body));
      default: throw new HttpError(400, "Unknown action.");
    }
  } catch (e) {
    return jsonError(e);
  }
}
