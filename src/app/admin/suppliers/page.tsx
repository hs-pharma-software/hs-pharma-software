"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, MapPin, RefreshCw, Search, Trash2, X } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { Input, Select } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { FormError } from "@/components/ui/FormError";
import { notify } from "@/lib/notify";
import { serverJson } from "@/lib/serverMode";
import type { DirectoryEntry, DistrictRow, TenantRow } from "@/server/supplierDirectory";

const card = "rounded-2xl bg-white p-4 shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04] sm:p-5";
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const call = async <T,>(action: string, body: Record<string, unknown> = {}) => (await serverJson<{ result: T }>("/api/catalog/suppliers/", { ...body, action })).result;
const TYPE_LABEL: Record<string, string> = { retail_pharmacy: "Pharmacy", medical_store: "Medical store", hospital_pharmacy: "Hospital pharmacy" };

type Tab = "businesses" | "review" | "directory";

/** Super Admin > Supplier Directory: districts given to pharmacies, suppliers waiting for approval, the directory itself. */
export default function SupplierDirectoryPage() {
  const [tab, setTab] = useState<Tab>("businesses");
  const [districts, setDistricts] = useState<DistrictRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const pending = useMemo(() => districts.reduce((n, d) => n + d.pending, 0), [districts]);

  const loadDistricts = useCallback(async () => {
    try { setDistricts(await call<DistrictRow[]>("districts")); } catch (e) { setError(msg(e)); }
  }, []);
  useEffect(() => { void loadDistricts(); }, [loadDistricts]);

  const total = districts.reduce((n, d) => n + d.approved, 0);
  return (
    <div>
      <PageHeader title="Supplier Directory" />
      <p className="mb-4 max-w-3xl text-sm text-neutral-600">
        {total.toLocaleString()} licensed distributors in {districts.length} districts. Give a pharmacy, medical store or hospital pharmacy a district and every distributor of that
        district is added to its own supplier list (and to MAVIN Offline). Suppliers a business adds itself come here for approval.
      </p>
      {error && <FormError message={error} className="mb-3" />}
      <div className="mb-4 flex flex-wrap gap-2">
        {([["businesses", "Businesses"], ["review", `To review${pending ? ` (${pending})` : ""}`], ["directory", "Directory"]] as [Tab, string][]).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={`rounded-full px-4 py-1.5 text-sm font-medium ${tab === k ? "bg-neutral-900 text-white" : "bg-white text-neutral-700 ring-1 ring-black/10 hover:bg-neutral-50"}`}>{label}</button>
        ))}
      </div>
      {tab === "businesses" && <Businesses districts={districts} onChanged={loadDistricts} />}
      {tab === "review" && <Review onChanged={loadDistricts} />}
      {tab === "directory" && <Directory districts={districts} onChanged={loadDistricts} />}
    </div>
  );
}

function Businesses({ districts, onChanged }: { districts: DistrictRow[]; onChanged: () => void }) {
  const [rows, setRows] = useState<TenantRow[] | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<TenantRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => { try { setRows(await call<TenantRow[]>("tenants")); } catch (e) { notify(msg(e)); } }, []);
  useEffect(() => { void load(); }, [load]);
  const shown = (rows ?? []).filter((t) => !q || t.name.toLowerCase().includes(q.toLowerCase()));

  async function refresh(t: TenantRow) {
    setBusy(t.id);
    try {
      const r = await call<{ added: number }>("refresh", { tenantId: t.id });
      notify(r.added ? `${r.added} suppliers added to ${t.name}.` : `${t.name} already has every supplier of its districts.`);
      void load();
    } catch (e) { notify(msg(e)); } finally { setBusy(null); }
  }

  return (
    <div className={card}>
      <div className="relative mb-3 max-w-sm"><Search className="absolute left-2.5 top-2 h-4 w-4 text-neutral-400" /><Input className="pl-8" placeholder="Find a business" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {!rows ? <p className="text-sm text-neutral-500">Loading...</p> : (
        <div className="divide-y divide-neutral-100">
          {shown.map((t) => (
            <div key={t.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-[12rem] flex-1">
                <div className="font-medium">{t.name}</div>
                <div className="text-xs text-neutral-500">{TYPE_LABEL[t.business_type ?? ""] ?? t.business_type} · {t.suppliers.toLocaleString()} suppliers from the directory</div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {t.districts.length ? t.districts.map((d) => <span key={d} className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-medium text-teal-800"><MapPin className="h-3 w-3" />{d}</span>) : <span className="text-xs text-neutral-400">No district</span>}
              </div>
              <div className="flex gap-2">
                {t.districts.length > 0 && <Button variant="secondary" loading={busy === t.id} onClick={() => void refresh(t)}><RefreshCw className="h-4 w-4" /> Add new</Button>}
                <Button onClick={() => setOpen(t)}>{t.districts.length ? "Change districts" : "Give districts"}</Button>
              </div>
            </div>
          ))}
          {!shown.length && <p className="py-4 text-sm text-neutral-500">No pharmacy found.</p>}
        </div>
      )}
      {open && <AssignModal tenant={open} districts={districts} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void load(); onChanged(); }} />}
    </div>
  );
}

function AssignModal({ tenant, districts, onClose, onDone }: { tenant: TenantRow; districts: DistrictRow[]; onClose: () => void; onDone: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set(tenant.districts));
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = districts.filter((d) => !q || d.district.toLowerCase().includes(q.toLowerCase()));
  const count = districts.filter((d) => picked.has(d.district)).reduce((n, d) => n + d.approved, 0);
  const toggle = (d: string) => setPicked((s) => { const n = new Set(s); if (n.has(d)) n.delete(d); else n.add(d); return n; });

  async function save() {
    setBusy(true); setError(null);
    try {
      const r = await call<{ added: number }>("assign", { tenantId: tenant.id, districts: [...picked] });
      notify(`${r.added.toLocaleString()} suppliers added to ${tenant.name}. They reach its computers on the next sync.`);
      onDone();
    } catch (e) { setError(msg(e)); } finally { setBusy(false); }
  }

  return (
    <Modal title={`Districts for ${tenant.name}`} onClose={onClose} width="max-w-2xl">
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-neutral-600">The distributors of the chosen districts become this business&apos;s own suppliers (balances start at 0). Taking a district off does not remove suppliers already added.</p>
        <Input placeholder="Find a district" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="grid max-h-80 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
          {shown.map((d) => (
            <label key={d.district} className={`flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 ring-1 ${picked.has(d.district) ? "bg-teal-50 ring-teal-300" : "ring-black/10 hover:bg-neutral-50"}`}>
              <input type="checkbox" checked={picked.has(d.district)} onChange={() => toggle(d.district)} />
              <span className="flex-1">{d.district}</span>
              <span className="text-xs tabular-nums text-neutral-500">{d.approved.toLocaleString()}</span>
            </label>
          ))}
        </div>
        {error && <FormError message={error} />}
        <div className="flex items-center justify-between gap-3">
          <span className="text-neutral-600">{picked.size} districts · {count.toLocaleString()} suppliers</span>
          <div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save and add suppliers</Button></div>
        </div>
      </div>
    </Modal>
  );
}

function Review({ onChanged }: { onChanged: () => void }) {
  const [rows, setRows] = useState<DirectoryEntry[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setRows(await call<DirectoryEntry[]>("pending")); } catch (e) { notify(msg(e)); } }, []);
  useEffect(() => { void load(); }, [load]);

  async function decide(ids: string[], approve: boolean) {
    setBusy(true);
    try {
      const r = await call<{ added?: number; businesses?: number }>("review", { ids, approve });
      notify(approve ? `Approved. ${r.added ?? 0} supplier rows added to ${r.businesses ?? 0} businesses.` : "Removed.");
      await load(); onChanged();
    } catch (e) { notify(msg(e)); } finally { setBusy(false); }
  }

  return (
    <div className={card}>
      {!rows ? <p className="text-sm text-neutral-500">Loading...</p> : !rows.length ? <p className="text-sm text-neutral-500">Nothing waiting. Suppliers businesses add themselves appear here.</p> : (
        <>
          <div className="mb-3 flex justify-end gap-2">
            <Button variant="secondary" loading={busy} onClick={() => void decide(rows.map((r) => r.id), false)}>Remove all</Button>
            <Button loading={busy} onClick={() => void decide(rows.map((r) => r.id), true)}><Check className="h-4 w-4" /> Approve all {rows.length}</Button>
          </div>
          <div className="divide-y divide-neutral-100">
            {rows.map((r) => (
              <div key={r.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <div className="min-w-[14rem] flex-1">
                  <div className="font-medium">{r.name}</div>
                  <div className="text-xs text-neutral-500">{r.district}{r.town ? ` · ${r.town}` : ""} · added by {r.source_tenant_name ?? "a business"}{r.phone ? ` · ${r.phone}` : ""}</div>
                  {r.address && <div className="text-xs text-neutral-500">{r.address}</div>}
                </div>
                <Button variant="secondary" disabled={busy} onClick={() => void decide([r.id], false)}><X className="h-4 w-4" /></Button>
                <Button disabled={busy} onClick={() => void decide([r.id], true)}><Check className="h-4 w-4" /></Button>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Directory({ districts, onChanged }: { districts: DistrictRow[]; onChanged: () => void }) {
  const [district, setDistrict] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ rows: DirectoryEntry[]; more: boolean } | null>(null);
  const [edit, setEdit] = useState<Partial<DirectoryEntry> | null>(null);
  const load = useCallback(async () => {
    try { setData(await call<{ rows: DirectoryEntry[]; more: boolean }>("list", { district, q, page })); } catch (e) { notify(msg(e)); }
  }, [district, q, page]);
  useEffect(() => { const t = setTimeout(() => void load(), 250); return () => clearTimeout(t); }, [load]);

  async function remove(r: DirectoryEntry) {
    if (!window.confirm(`Remove ${r.name} from the directory? Businesses that already have it keep it.`)) return;
    try { await call("remove", { id: r.id }); void load(); onChanged(); } catch (e) { notify(msg(e)); }
  }

  return (
    <div className={card}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Select value={district} onChange={(e) => { setDistrict(e.target.value); setPage(0); }} className="max-w-[14rem]">
          <option value="">All districts</option>
          {districts.map((d) => <option key={d.district} value={d.district}>{d.district} ({d.approved})</option>)}
        </Select>
        <div className="relative max-w-xs flex-1"><Search className="absolute left-2.5 top-2 h-4 w-4 text-neutral-400" /><Input className="pl-8" placeholder="Name, licence or town" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} /></div>
        <Button className="ml-auto" onClick={() => setEdit({ district })}>Add distributor</Button>
      </div>
      {!data ? <p className="text-sm text-neutral-500">Loading...</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-neutral-500"><tr><th className="py-2 pr-3">Name</th><th className="pr-3">District / town</th><th className="pr-3">Licence</th><th className="pr-3">Address</th><th /></tr></thead>
            <tbody className="divide-y divide-neutral-100">
              {data.rows.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className="py-2 pr-3 font-medium">{r.name}{r.approved === 0 && <span className="ml-2 rounded bg-amber-100 px-1.5 text-[11px] text-amber-800">waiting</span>}</td>
                  <td className="pr-3">{r.district}{r.town ? <span className="block text-xs text-neutral-500">{r.town}</span> : null}</td>
                  <td className="pr-3 font-mono text-xs">{r.licence_no ?? "—"}</td>
                  <td className="pr-3 text-xs text-neutral-600">{r.address ?? "—"}</td>
                  <td className="whitespace-nowrap text-right">
                    <button className="px-2 text-xs text-teal-700 hover:underline" onClick={() => setEdit(r)}>Edit</button>
                    <button className="px-1 text-rose-600" aria-label="Remove" onClick={() => void remove(r)}><Trash2 className="inline h-4 w-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.rows.length && <p className="py-4 text-sm text-neutral-500">No distributor found.</p>}
          <div className="mt-3 flex items-center justify-between">
            <Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <span className="text-xs text-neutral-500">Page {page + 1}</span>
            <Button variant="secondary" disabled={!data.more} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </div>
      )}
      {edit && <EditModal entry={edit} districts={districts} onClose={() => setEdit(null)} onDone={() => { setEdit(null); void load(); onChanged(); }} />}
    </div>
  );
}

function EditModal({ entry, districts, onClose, onDone }: { entry: Partial<DirectoryEntry>; districts: DistrictRow[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: entry.name ?? "", district: entry.district ?? "", town: entry.town ?? "", licence_no: entry.licence_no ?? "", phone: entry.phone ?? "", address: entry.address ?? "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function save() {
    setBusy(true); setError(null);
    try { await call("save", { id: entry.id, ...f }); onDone(); } catch (e) { setError(msg(e)); } finally { setBusy(false); }
  }
  return (
    <Modal title={entry.id ? "Edit distributor" : "Add distributor"} onClose={onClose} width="max-w-lg">
      <div className="flex flex-col gap-3 text-sm">
        <Input placeholder="Name" value={f.name} onChange={set("name")} />
        <Select value={f.district} onChange={set("district")}><option value="">District</option>{districts.map((d) => <option key={d.district} value={d.district}>{d.district}</option>)}</Select>
        <Input placeholder="Town" value={f.town} onChange={set("town")} />
        <Input placeholder="Licence no" value={f.licence_no} onChange={set("licence_no")} />
        <Input placeholder="Phone" value={f.phone} onChange={set("phone")} />
        <Input placeholder="Address" value={f.address} onChange={set("address")} />
        {error && <FormError message={error} />}
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={() => void save()}>Save</Button></div>
      </div>
    </Modal>
  );
}
