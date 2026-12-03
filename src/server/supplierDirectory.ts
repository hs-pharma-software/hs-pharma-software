/** Super Admin > Supplier Directory (schema v118, v119).
 *
 * - The directory holds the licensed distributors of every district (the DRAP list, 4,700+ rows).
 * - The Super Admin gives a pharmacy, medical store or hospital pharmacy one or more districts. Every
 *   approved distributor of those districts is then added to that business's own supplier list (its own
 *   rows: opening balance, purchases and ledger stay the business's). The rows are written on the server,
 *   so the change log carries them to the Windows copy (MAVIN Offline) by itself.
 * - A supplier a business adds itself reaches the directory through a database trigger (v119), waiting
 *   for approval here. Approved, it is added to every business that has that district.
 * A business never reads the directory itself: only its own supplier rows. */
import { randomUUID } from "node:crypto";
import { HttpError } from "./db";
import type { Caller } from "./sqlPolicy";
import type { Sql } from "./subSupers";
import { isPharmacyFamilyType } from "../lib/catalogAccess";

if (typeof window !== "undefined") throw new Error("src/server is server-only code.");

const str = (v: unknown) => (v == null || String(v).trim() === "" ? null : String(v).trim());
const PAGE = 100;
/** How many supplier rows go into one write. */
const CHUNK = 100;

/** The directory's key for a name: lower case, without a leading "M/S" (the SQL trigger writes the same). */
export function nameKey(name: string): string {
  const t = name.trim();
  return (/^m\/s /i.test(t) ? t.slice(4) : t).trim().toLowerCase();
}

function requireOwner(caller: Caller) {
  if (caller.role !== "super_admin" || caller.platformRole) throw new HttpError(403, "Only the platform owner manages the supplier directory.");
}

export interface DirectoryEntry {
  id: string; district: string; town: string | null; name: string; licence_no: string | null; address: string | null;
  phone: string | null; source: string; approved: number; source_tenant_id: string | null; source_tenant_name?: string | null;
}
export interface DistrictRow { district: string; approved: number; pending: number; businesses: number }
export interface TenantRow { id: string; name: string; business_type: string | null; districts: string[]; suppliers: number }

/** Adds the approved distributors of `districts` that the business does not have yet. */
export async function copyToBusiness(sql: Sql, tenantId: string, districts: string[]): Promise<number> {
  if (!districts.length) return 0;
  const have = await sql.execute(`SELECT directory_id, name FROM suppliers WHERE tenant_id = ? AND deleted_at IS NULL`, [tenantId]);
  const linked = new Set(have.rows.map((r) => String(r.directory_id ?? "")).filter(Boolean));
  const names = new Set(have.rows.map((r) => nameKey(String(r.name ?? ""))));
  let added = 0;
  const now = new Date().toISOString();
  for (const district of districts) {
    const rows = (await sql.execute(
      `SELECT id, town, name, name_key, licence_no, address, phone FROM supplier_directory WHERE district = ? AND approved = 1 AND deleted_at IS NULL ORDER BY name`,
      [district])).rows;
    const todo = rows.filter((r) => !linked.has(String(r.id)) && !names.has(String(r.name_key)));
    for (let i = 0; i < todo.length; i += CHUNK) {
      const part = todo.slice(i, i + CHUNK);
      await sql.batch(part.map((r) => ({
        sql: `INSERT INTO suppliers (id, tenant_id, name, phone, address, town, licence_no, directory_id, opening_balance, balance_type, discount_pct, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'payable', 0, ?, ?)`,
        args: [randomUUID(), tenantId, String(r.name), str(r.phone), str(r.address), str(r.town), str(r.licence_no), String(r.id), now, now],
      })));
      for (const r of part) { linked.add(String(r.id)); names.add(String(r.name_key)); }
      added += part.length;
    }
  }
  return added;
}

async function pharmacyTenant(sql: Sql, id: unknown) {
  const t = typeof id === "string" && id ? (await sql.execute(`SELECT id, name, business_type FROM tenants WHERE id = ? AND deleted_at IS NULL`, [id])).rows[0] : undefined;
  if (!t) throw new HttpError(404, "Business not found.");
  if (!isPharmacyFamilyType(str(t.business_type))) throw new HttpError(400, `${t.name} is not a pharmacy, medical store or hospital pharmacy.`);
  return t;
}

export async function supplierDirectoryAction(sql: Sql, caller: Caller, b: Record<string, unknown>): Promise<unknown> {
  requireOwner(caller);
  const action = String(b.action ?? "");
  const now = new Date().toISOString();

  if (action === "districts") {
    const rows = (await sql.execute(
      `SELECT district, SUM(CASE WHEN approved = 1 THEN 1 ELSE 0 END) AS approved, SUM(CASE WHEN approved = 0 THEN 1 ELSE 0 END) AS pending
         FROM supplier_directory WHERE deleted_at IS NULL GROUP BY district ORDER BY district`)).rows;
    const used = new Map((await sql.execute(`SELECT district, COUNT(*) AS n FROM tenant_supplier_districts GROUP BY district`)).rows.map((r) => [String(r.district), Number(r.n)]));
    return rows.map((r): DistrictRow => ({ district: String(r.district), approved: Number(r.approved), pending: Number(r.pending), businesses: used.get(String(r.district)) ?? 0 }));
  }

  if (action === "tenants") {
    const t = (await sql.execute(
      `SELECT id, name, business_type FROM tenants WHERE deleted_at IS NULL AND business_type IN ('retail_pharmacy', 'medical_store', 'hospital_pharmacy') ORDER BY name`)).rows;
    const d = (await sql.execute(`SELECT tenant_id, district FROM tenant_supplier_districts ORDER BY district`)).rows;
    const counts = (await sql.execute(`SELECT tenant_id, COUNT(*) AS n FROM suppliers WHERE deleted_at IS NULL AND directory_id IS NOT NULL GROUP BY tenant_id`)).rows;
    const nOf = new Map(counts.map((r) => [String(r.tenant_id), Number(r.n)]));
    return t.map((r): TenantRow => ({
      id: String(r.id), name: String(r.name), business_type: str(r.business_type),
      districts: d.filter((x) => x.tenant_id === r.id).map((x) => String(x.district)), suppliers: nOf.get(String(r.id)) ?? 0,
    }));
  }

  if (action === "assign") {
    const t = await pharmacyTenant(sql, b.tenantId);
    const known = new Set((await sql.execute(`SELECT DISTINCT district FROM supplier_directory WHERE deleted_at IS NULL`)).rows.map((r) => String(r.district)));
    const districts = [...new Set((Array.isArray(b.districts) ? b.districts : []).map((x) => String(x).trim()).filter(Boolean))];
    const unknown = districts.find((d) => !known.has(d));
    if (unknown) throw new HttpError(400, `${unknown} is not a district in the directory.`);
    await sql.batch([
      { sql: `DELETE FROM tenant_supplier_districts WHERE tenant_id = ?`, args: [String(t.id)] },
      ...districts.map((d) => ({ sql: `INSERT INTO tenant_supplier_districts (tenant_id, district, assigned_at, assigned_by) VALUES (?, ?, ?, ?)`, args: [String(t.id), d, now, caller.userId] })),
    ]);
    const added = await copyToBusiness(sql, String(t.id), districts);
    return { districts, added };
  }

  if (action === "refresh") {
    const t = await pharmacyTenant(sql, b.tenantId);
    const d = (await sql.execute(`SELECT district FROM tenant_supplier_districts WHERE tenant_id = ?`, [String(t.id)])).rows.map((r) => String(r.district));
    return { added: await copyToBusiness(sql, String(t.id), d) };
  }

  if (action === "list") {
    const district = str(b.district);
    const q = str(b.q);
    const status = b.status === "pending" ? 0 : b.status === "approved" ? 1 : null;
    const page = Math.max(0, Math.floor(Number(b.page) || 0));
    const where: string[] = ["d.deleted_at IS NULL"];
    const args: unknown[] = [];
    if (district) { where.push("d.district = ?"); args.push(district); }
    if (status !== null) { where.push("d.approved = ?"); args.push(status); }
    if (q) { where.push("(d.name_key LIKE ? OR LOWER(d.licence_no) LIKE ? OR LOWER(COALESCE(d.town, '')) LIKE ?)"); const l = `%${q.toLowerCase()}%`; args.push(l, l, l); }
    const rows = (await sql.execute(
      `SELECT d.id, d.district, d.town, d.name, d.licence_no, d.address, d.phone, d.source, d.approved, d.source_tenant_id, t.name AS source_tenant_name
         FROM supplier_directory d LEFT JOIN tenants t ON t.id = d.source_tenant_id
        WHERE ${where.join(" AND ")} ORDER BY d.approved, d.district, d.name LIMIT ${PAGE + 1} OFFSET ${page * PAGE}`, args)).rows;
    return { rows: rows.slice(0, PAGE) as unknown as DirectoryEntry[], more: rows.length > PAGE };
  }

  if (action === "pending") {
    const rows = (await sql.execute(
      `SELECT d.id, d.district, d.town, d.name, d.licence_no, d.address, d.phone, d.source, d.approved, d.source_tenant_id, t.name AS source_tenant_name
         FROM supplier_directory d LEFT JOIN tenants t ON t.id = d.source_tenant_id
        WHERE d.deleted_at IS NULL AND d.approved = 0 ORDER BY d.created_at DESC LIMIT 300`)).rows;
    return rows as unknown as DirectoryEntry[];
  }

  if (action === "save") {
    // New or edited entry (the Super Admin's own: approved).
    const name = str(b.name);
    const district = str(b.district);
    if (!name || !district) throw new HttpError(400, "A name and a district are needed.");
    const id = str(b.id);
    const licence = str(b.licence_no);
    const dupe = (await sql.execute(`SELECT id FROM supplier_directory WHERE district = ? AND name_key = ? AND licence_key = ? AND deleted_at IS NULL AND id <> ?`, [district, nameKey(name), licence ?? "", id ?? ""])).rows[0];
    if (dupe) throw new HttpError(409, "The directory already has this name in this district.");
    if (id) {
      await sql.execute(`UPDATE supplier_directory SET district = ?, town = ?, name = ?, name_key = ?, licence_no = ?, licence_key = ?, address = ?, phone = ?, updated_at = ? WHERE id = ?`,
        [district, str(b.town), name, nameKey(name), licence, licence ?? "", str(b.address), str(b.phone), now, id]);
      return { id };
    }
    const nid = randomUUID();
    await sql.execute(
      `INSERT INTO supplier_directory (id, district, town, name, name_key, licence_no, licence_key, address, phone, source, approved, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'admin', 1, ?, ?)`,
      [nid, district, str(b.town), name, nameKey(name), licence, licence ?? "", str(b.address), str(b.phone), now, now]);
    return { id: nid, ...(await pushToBusinesses(sql, [nid])) };
  }

  if (action === "review") {
    const ids = (Array.isArray(b.ids) ? b.ids : [b.id]).map(String).filter(Boolean).slice(0, 300);
    if (!ids.length) throw new HttpError(400, "Choose the suppliers to review.");
    const marks = ids.map(() => "?").join(",");
    if (b.approve === true) {
      await sql.execute(`UPDATE supplier_directory SET approved = 1, updated_at = ? WHERE id IN (${marks}) AND deleted_at IS NULL`, [now, ...ids]);
      return pushToBusinesses(sql, ids);
    }
    await sql.execute(`UPDATE supplier_directory SET deleted_at = ?, updated_at = ? WHERE id IN (${marks})`, [now, now, ...ids]);
    return { rejected: ids.length };
  }

  if (action === "remove") {
    const id = str(b.id);
    if (!id) throw new HttpError(400, "Choose a supplier.");
    await sql.execute(`UPDATE supplier_directory SET deleted_at = ?, updated_at = ? WHERE id = ?`, [now, now, id]);
    return { removed: true };
  }

  throw new HttpError(400, "Unknown supplier directory action.");
}

/** Approved entries go to every business that has their district (the business's own supplier row is made once). */
export async function pushToBusinesses(sql: Sql, ids: string[]): Promise<{ businesses: number; added: number }> {
  const marks = ids.map(() => "?").join(",");
  const rows = (await sql.execute(`SELECT DISTINCT district FROM supplier_directory WHERE id IN (${marks}) AND approved = 1 AND deleted_at IS NULL`, ids)).rows.map((r) => String(r.district));
  if (!rows.length) return { businesses: 0, added: 0 };
  const dm = rows.map(() => "?").join(",");
  const tenants = (await sql.execute(
    `SELECT DISTINCT d.tenant_id, d.district FROM tenant_supplier_districts d JOIN tenants t ON t.id = d.tenant_id AND t.deleted_at IS NULL WHERE d.district IN (${dm})`, rows)).rows;
  const byTenant = new Map<string, string[]>();
  for (const r of tenants) byTenant.set(String(r.tenant_id), [...(byTenant.get(String(r.tenant_id)) ?? []), String(r.district)]);
  let added = 0;
  for (const [tenantId, districts] of byTenant) added += await copyToBusiness(sql, tenantId, districts);
  return { businesses: byTenant.size, added };
}
