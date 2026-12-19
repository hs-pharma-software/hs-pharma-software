/** Products for the Android app (src/server/appReads.ts): ?q=&offset= for a page of the list, ?id= for one product with its batches. */
import { callerOf, clientIp, HttpError, jsonError, runForCaller } from "@/server/db";
import { branchScopeFor } from "@/server/branches";
import { sqlForServer } from "@/server/subSupersApi";
import { createProduct, listProducts, productDetail, productOptions } from "@/server/appReads";
import type { Runner } from "@/server/appDocs";
import { catalogDefaults } from "@/server/catalogPrices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  try {
    const caller = await callerOf(req);
    if (!caller.tenantId) throw new HttpError(403, "This login is not attached to a business.");
    const branch = await branchScopeFor(sqlForServer(), caller, req.headers.get("x-branch"));
    const ip = clientIp(req);
    const run: Runner = (stmts, batch) => runForCaller(caller, stmts, batch, ip, branch);
    const u = new URL(req.url);
    const id = u.searchParams.get("id");
    // The Add Product form's choices: units, and where a pharmacy's product goes.
    if (u.searchParams.get("options")) return Response.json(await productOptions(run, caller, caller.tenantId), { headers: { "Cache-Control": "private, no-store" } });
    const body = id
      ? await productDetail(run, caller.tenantId, id)
      : await listProducts(run, caller.tenantId, { search: u.searchParams.get("q"), offset: Number(u.searchParams.get("offset") ?? 0) });
    // A purchase's search: a shared product the business never priced starts at the catalogue's usual price.
    if ("rows" in body && u.searchParams.get("for") === "purchase") {
      const unpriced = body.rows.filter((p) => !p.salePrice);
      const usual = unpriced.length ? await catalogDefaults(sqlForServer(), caller, unpriced.map((p) => p.id)).catch(() => null) : null;
      if (usual) for (const p of unpriced) p.salePrice = usual[p.id]?.salePrice ?? 0;
    }
    return Response.json(body, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    return jsonError(e);
  }
}

/** A new product from the phone: name, barcode, unit, prices and opening stock (as the website's Add Product form). */
export async function POST(req: Request): Promise<Response> {
  try {
    const caller = await callerOf(req);
    if (!caller.tenantId) throw new HttpError(403, "This login is not attached to a business.");
    if (caller.role === "staff" && Array.isArray(caller.permissions) && !["products", "es_products", "dist_catalog"].some((k) => caller.permissions!.includes(k))) {
      throw new HttpError(403, "Your login cannot add products. Ask the owner to allow it.");
    }
    const branch = await branchScopeFor(sqlForServer(), caller, req.headers.get("x-branch"));
    const ip = clientIp(req);
    const run: Runner = (stmts, batch) => runForCaller(caller, stmts, batch, ip, branch);
    return Response.json({ row: await createProduct(run, caller, caller.tenantId, await req.json().catch(() => ({}))) });
  } catch (e) {
    return jsonError(e);
  }
}
