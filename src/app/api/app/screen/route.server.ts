/** The Android app's described pages (src/server/appScreens). */
import { callerOf, HttpError, jsonError, schemaInfo } from "@/server/db";
import { branchScopeFor } from "@/server/branches";
import { sqlForServer } from "@/server/subSupersApi";
import { screens } from "@/server/appScreens";
import type { ScreenEnv } from "@/server/appScreens/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function envOf(req: Request): Promise<ScreenEnv> {
  const caller = await callerOf(req);
  if (!caller.tenantId) throw new HttpError(403, "This login is not attached to a business.");
  const sql = sqlForServer();
  return { sql, caller, schema: await schemaInfo(), branch: await branchScopeFor(sql, caller, req.headers.get("x-branch")) };
}

export async function GET(req: Request): Promise<Response> {
  try {
    const { page, ...params } = Object.fromEntries(new URL(req.url).searchParams);
    return Response.json(await screens.view(await envOf(req), page, params));
  } catch (e) {
    return jsonError(e);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const env = await envOf(req);
    return Response.json(await screens.act(env, await req.json()));
  } catch (e) {
    return jsonError(e);
  }
}
