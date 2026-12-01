/** Super Admin > Billing, Settings, Reports and the Overview
 * (src/server/platformBilling.ts). Super Admin only. */
import { callerOf, jsonError, HttpError } from "@/server/db";
import { sqlForServer } from "@/server/subSupersApi";
import * as billing from "@/server/platformBilling";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  try {
    const caller = await callerOf(req);
    const sql = sqlForServer();
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    let result: unknown;
    switch (b.action) {
      case "overview": result = await billing.overview(sql, caller); break;
      case "settings": result = await billing.getSettings(sql, caller); break;
      case "saveSettings": result = await billing.saveSettings(sql, caller, b.settings); break;
      case "tenants": result = await billing.listTenants(sql, caller); break;
      case "invoices": result = await billing.listInvoices(sql, caller, b); break;
      case "invoice": result = await billing.getInvoice(sql, caller, b.id); break;
      case "create": result = await billing.createInvoice(sql, caller, b); break;
      case "bulkPreview": result = await billing.bulkPreview(sql, caller, b); break;
      case "bulkCreate": result = await billing.bulkCreate(sql, caller, b); break;
      case "pay": result = await billing.recordPayment(sql, caller, b.id, b); break;
      case "reversePayment": result = await billing.reversePayment(sql, caller, b.id, b.reason); break;
      case "cancel": result = await billing.cancelInvoice(sql, caller, b.id, b.reason); break;
      case "reminder": result = await billing.logReminder(sql, caller, b); break;
      case "reports": result = await billing.reports(sql, caller, b); break;
      // MAVIN for Windows: what was done without internet, and its copy.
      case "sync": result = await billing.applyOps(sql, caller, b.ops); break;
      case "snapshot": result = await billing.snapshot(sql, caller); break;
      default: throw new HttpError(400, "Unknown action.");
    }
    return Response.json({ result }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}
