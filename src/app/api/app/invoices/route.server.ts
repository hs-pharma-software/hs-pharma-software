/** Sale invoices for the Android app (src/server/appReads.ts): ?q=&offset= for a page of the list, ?id= for one invoice with its items and what this login may do with it (&status=due|paid narrows the list). */
import { callerOf, clientIp, HttpError, jsonError, runForCaller } from "@/server/db";
import { branchScopeFor } from "@/server/branches";
import { sqlForServer } from "@/server/subSupersApi";
import { invoiceDetail, listInvoices } from "@/server/appReads";
import { requireModule, type Runner } from "@/server/appDocs";
import { invoiceCan } from "@/server/appInvoiceCan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  try {
    const caller = await callerOf(req);
    if (!caller.tenantId) throw new HttpError(403, "This login is not attached to a business.");
    requireModule(caller, "invoices");
    const branch = await branchScopeFor(sqlForServer(), caller, req.headers.get("x-branch"));
    const ip = clientIp(req);
    const run: Runner = (stmts, batch) => runForCaller(caller, stmts, batch, ip, branch);
    const u = new URL(req.url);
    const id = u.searchParams.get("id");
    let body: unknown;
    if (id) {
      const invoice = await invoiceDetail(run, caller.tenantId, id);
      body = { ...invoice, can: invoiceCan(caller, invoice) };
    } else {
      body = await listInvoices(run, caller.tenantId, { search: u.searchParams.get("q"), offset: Number(u.searchParams.get("offset") ?? 0), status: u.searchParams.get("status") });
    }
    return Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}
