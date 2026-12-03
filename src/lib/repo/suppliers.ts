import { createTenantRepo } from "./base";
import { useAuthStore } from "@/store/authStore";
import type { Supplier } from "../types";

const repo = createTenantRepo<Supplier>("suppliers");

/** A pharmacy given a district has hundreds of suppliers (the licensed distributors of its district).
 * MAVIN.pk is billed for every row read, so the whole list is read once and kept for a minute in the
 * browser, instead of again at every purchase or order form. It is dropped at once by any change made
 * here, and is never shared between businesses. */
const KEEP_MS = 60_000;
let kept: { tenant: string; at: number; rows: Supplier[] } | null = null;
const tenant = () => useAuthStore.getState().currentTenant?.id ?? "";

export const suppliersRepo = {
  ...repo,
  async list(opts: Parameters<typeof repo.list>[0] = {}): Promise<Supplier[]> {
    if (opts.where || opts.params || opts.orderBy) return repo.list(opts);
    const t = tenant();
    if (kept && t && kept.tenant === t && Date.now() - kept.at < KEEP_MS) return kept.rows;
    const rows = await repo.list();
    kept = t ? { tenant: t, at: Date.now(), rows } : null;
    return rows;
  },
  async create(data: Parameters<typeof repo.create>[0]) { kept = null; return repo.create(data); },
  async update(id: string, data: Parameters<typeof repo.update>[1]) { kept = null; return repo.update(id, data); },
  async remove(...a: Parameters<typeof repo.remove>) { kept = null; return repo.remove(...a); },
};
