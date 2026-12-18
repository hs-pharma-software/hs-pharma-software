"use client";

import { ArrowLeft, Check, KeyRound, Pencil, X } from "lucide-react";
import { useState } from "react";
import { OFFICE_APPS } from "../office.ts";
import { SHOP_TOOLS } from "../shop-tools.ts";
import { api, Problem, rupees, useAction, useLoad } from "./client.tsx";

const when = (value: string | null) => (value ? new Date(value).toLocaleDateString("en-PK", { day: "numeric", month: "short", year: "numeric" }) : "—");
const tone = (approval: string) => (approval === "approved" ? "good" : approval === "pending" ? "warn" : "bad");

/** One shop in full, with editing and suspending. */
export function AdminShop({ id, role, onBack }: { id: string; role: string; onBack: () => void }) {
  const shop = useLoad<any>(`/admin/shops/${id}`);
  const action = useAction();
  const [editing, setEditing] = useState(false);
  const [code, setCode] = useState("");
  const [given, setGiven] = useState<{ name: string; login: string; password: string } | null>(null);
  const canEdit = role === "admin" || role === "operations";
  const canBill = role === "admin" || role === "finance";
  const s = shop.data;

  const send = (path: string, body: unknown) => action.run(async () => { await api(path, { body }); await shop.reload(); });
  const decide = (decision: string) => {
    const note = decision === "approved" ? "" : prompt("Reason (the shop will see it)");
    if (note !== null) void send(`/admin/shops/${id}/decision`, { decision, note });
  };

  const back = <button className="ghost" onClick={onBack}><ArrowLeft size={18} aria-hidden />All shops</button>;
  if (!s) return <>{back}<Problem text={shop.error?.message ?? ""} /></>;
  const branch = s.branches[0];
  const owner = s.people.find((p: any) => p.role === "owner");

  return (
    <>
      {back}
      <Problem text={action.error} />
      <section className="card" style={{ marginTop: ".8rem" }}>
        <div className="row between">
          <h2 style={{ margin: 0 }}>{s.name}</h2>
          <span className={`tag dot ${tone(s.approval)}`}>{s.approval}</span>
          {s.premium_at && <span className="tag good">Premium</span>}
        </div>
        {s.approval !== "approved" && s.approval_note && <p className="muted">Reason: {s.approval_note}</p>}
        {canEdit && (
          <div className="row" style={{ marginTop: ".8rem" }}>
            {!editing && <button onClick={() => setEditing(true)}><Pencil size={18} aria-hidden />Edit details</button>}
            {s.approval !== "approved" && <button onClick={() => decide("approved")}>{s.approval === "suspended" ? "Reactivate shop" : "Approve"}</button>}
            {s.approval === "pending" && <button className="danger" onClick={() => decide("rejected")}>Reject</button>}
            {s.approval === "approved" && <button className="danger" onClick={() => decide("suspended")}>Suspend shop</button>}
            {!s.premium_at && <button disabled={action.busy} onClick={() => confirm(`Make ${s.name} a premium shop? The PrintLey logo is left off its prints and it gets the gold crown, with no campaign task to finish.`) && void send(`/admin/shops/${id}/premium`, { premium: true })}>Mark premium</button>}
            {s.premium_at && <button disabled={action.busy} onClick={() => void send(`/admin/shops/${id}/premium`, { premium: false })}>Remove premium</button>}
          </div>
        )}
      </section>

      {editing ? (
        <EditShop shop={s} busy={action.busy} onCancel={() => setEditing(false)} onSave={async (body) => { if (await send(`/admin/shops/${id}`, body)) setEditing(false); }} />
      ) : (
        <div className="grid" style={{ marginBottom: ".9rem" }}>
          <div className="card">
            <h3>Owner</h3>
            <p>{owner?.name}<br />{owner?.email}<br />{owner?.phone}</p>
          </div>
          <div className="card">
            <h3>Shop</h3>
            <p>{branch?.address}<br />{branch?.city}<br /><a href={`/p/${branch?.slug}`} target="_blank" rel="noreferrer">/p/{branch?.slug}</a><br /><span className="muted">Joined {when(s.created_at)}{s.referral_code ? ` · referral ${s.referral_code}` : ""}{s.shop_code ? ` · shop code ${s.shop_code}` : ""}</span></p>
          </div>
        </div>
      )}

      {!editing && (
        <PlanBox key={`${s.plan_id}-${s.billing_cycle}`} shop={s} canEdit={canEdit} busy={action.busy} onSave={(planId, billingCycle) => send(`/admin/shops/${id}`, { ...details(s), planId, billingCycle })} />
      )}
      <OfficeBox key={(s.office_apps ?? []).join()} apps={s.office_apps ?? []} canEdit={canEdit} busy={action.busy} onSave={(apps) => send(`/admin/shops/${id}/office`, { apps })} />
      <ToolsBox key={s.tools_off.join()} off={s.tools_off} canEdit={canEdit} busy={action.busy} onSave={(off) => send(`/admin/shops/${id}/tools`, { off })} />

      <div className="grid" style={{ marginBottom: ".9rem" }}>
        <div className="card">
          <h3>Can customers order?</h3>
          {s.checks.map((c: any) => (
            <div className="row" key={c.key} style={{ color: c.ok ? "var(--good)" : "var(--bad)" }}>
              {c.ok ? <Check size={18} aria-label="Yes" /> : <X size={18} aria-label="No" />}
              <span>{c.label}</span>
            </div>
          ))}
        </div>
        <div className="card">
          <h3>Orders</h3>
          <div className="big">{s.orders.month}</div>
          <div className="muted">in the last 30 days · {s.orders.total} in all</div>
        </div>
        <div className="card">
          <h3>Computers and printers</h3>
          {!s.computers.length && <p className="muted">No computer connected yet.</p>}
          {s.computers.map((c: any) => (
            <div className="row between" key={c.id}><span>{c.name} {c.version && <span className="muted">v{c.version}</span>}</span><span className={`tag ${c.online ? "good" : "bad"}`}>{c.online ? "Online" : "Offline"}</span></div>
          ))}
          {s.printers.map((p: any) => (
            <div className="row between muted" key={p.id}><span>{p.system_name}</span><span>{p.enabled ? p.health.replace("_", " ") : "switched off"}</span></div>
          ))}
          {canEdit && (code ? (
            <div className="note">Connection code. Type it in PrintLey Shop on the shop computer within 10 minutes: <div className="code">{code}</div></div>
          ) : (
            <button className="ghost" disabled={action.busy} onClick={() => action.run(async () => setCode((await api(`/admin/shops/${id}/pairing-code`, { body: {} })).code))}>Get a connection code</button>
          ))}
        </div>
      </div>

      <section className="card scroll">
        <h3>Subscription invoices</h3>
        <table><tbody>
          {s.invoices.map((i: any) => (
            <tr key={i.id}>
              <td>{i.number}</td><td>{when(i.created_at)}</td><td>{rupees(i.amount_paisa)}</td>
              <td>
                {i.status === "due" && canBill ? (
                  <button className="ghost" onClick={() => { const ref = prompt(`Payment reference for ${i.number} (${rupees(i.amount_paisa)})`); if (ref) void send(`/admin/invoices/${i.id}/paid`, { reference: ref }); }}>Record payment</button>
                ) : (
                  <span className={`tag ${i.status === "paid" ? "good" : "warn"}`}>{i.status}{i.reference ? ` · ${i.reference}` : ""}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody></table>
      </section>

      <section className="card scroll">
        <h3>Logins</h3>
        {given && <div className="note" role="status">Temporary password for {given.name} ({given.login}): <strong style={{ letterSpacing: ".1em" }}>{given.password}</strong>. It is shown only once. They choose their own password when they sign in.</div>}
        <table><tbody>
          {s.people.map((p: any) => (
            <tr key={p.email}>
              <td>{p.name}</td><td>{p.email}</td><td>{p.role}</td><td>{p.active ? "" : "switched off"}</td>
              <td>
                {canEdit && (
                  <button className="ghost" disabled={action.busy} onClick={() => {
                    if (!confirm(`Make a temporary password for ${p.name}? Check first that it is really them asking. They are signed out everywhere.`)) return;
                    void action.run(async () => setGiven(await api(`/admin/shops/${id}/reset-password`, { body: { email: p.email } })));
                  }}><KeyRound size={18} aria-hidden />Reset password</button>
                )}
              </td>
            </tr>
          ))}
        </tbody></table>
      </section>
    </>
  );
}

/** The shop's details as the edit route takes them. */
function details(shop: any) {
  const owner = shop.people.find((p: any) => p.role === "owner");
  const branch = shop.branches[0];
  return { name: shop.name, ownerName: owner?.name ?? "", email: owner?.email ?? "", phone: branch?.phone ?? "", city: branch?.city ?? "", address: branch?.address ?? "", planId: shop.plan_id, billingCycle: shop.billing_cycle };
}

function PlanBox({ shop, canEdit, busy, onSave }: { shop: any; canEdit: boolean; busy: boolean; onSave: (planId: string, billingCycle: string) => void }) {
  const plans = useLoad<any[]>("/public/plans");
  const [planId, setPlanId] = useState<string>(shop.plan_id);
  const [cycle, setCycle] = useState<string>(shop.billing_cycle);
  const changed = planId !== shop.plan_id || cycle !== shop.billing_cycle;
  return (
    <section className="card">
      <h3>Plan</h3>
      <p>{shop.plan} ({shop.billing_cycle}) · Subscription: {shop.subscription?.status.replace("_", " ") ?? "none"}{shop.subscription?.ends_at ? ` · runs until ${when(shop.subscription.ends_at)}` : ""}</p>
      {canEdit && (
        <>
          <div className="grid">
            <label>Plan
              <select value={planId} onChange={(e) => setPlanId(e.target.value)}>
                {(plans.data ?? [{ id: shop.plan_id, name: shop.plan }]).map((p) => <option key={p.id} value={p.id}>{p.name}{p.monthly_paisa !== undefined ? ` · ${rupees(cycle === "yearly" ? p.yearly_paisa : p.monthly_paisa)}` : ""}</option>)}
              </select>
            </label>
            <label>Billing
              <select value={cycle} onChange={(e) => setCycle(e.target.value)}>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </select>
            </label>
          </div>
          <button disabled={busy || !changed} onClick={() => onSave(planId, cycle)}>Update plan</button>
          <p className="muted" style={{ margin: ".6rem 0 0" }}>The new plan&apos;s limits apply at once. An unpaid invoice changes to the new price.</p>
        </>
      )}
    </section>
  );
}

function OfficeBox({ apps, canEdit, busy, onSave }: { apps: string[]; canEdit: boolean; busy: boolean; onSave: (apps: string[]) => void }) {
  const [draft, setDraft] = useState<string[]>(apps);
  const changed = [...draft].sort().join() !== [...apps].sort().join();
  return (
    <section className="card">
      <div className="row between">
        <h3 style={{ margin: 0 }}>Mavin Office</h3>
        <span className={`tag ${draft.length ? "good" : "warn"}`}>{apps.length} of {OFFICE_APPS.length} on</span>
      </div>
      <p className="muted">Tick the apps this shop may use. They appear in the shop's portal under Mavin Office.</p>
      <div className="grid">
        {OFFICE_APPS.map((a) => (
          <label className="check" key={a.id}>
            <input type="checkbox" disabled={!canEdit} checked={draft.includes(a.id)} onChange={(e) => setDraft(e.target.checked ? [...draft, a.id] : draft.filter((x) => x !== a.id))} />
            {a.title} <span className="muted">· like {a.stands}</span>
          </label>
        ))}
      </div>
      {canEdit && (
        <div className="row" style={{ marginTop: ".8rem" }}>
          <button disabled={busy || !changed} onClick={() => onSave(draft)}>Save Mavin Office</button>
          <button type="button" className="ghost" onClick={() => setDraft(OFFICE_APPS.map((a) => a.id))}>All on</button>
          <button type="button" className="ghost" onClick={() => setDraft([])}>All off</button>
        </div>
      )}
    </section>
  );
}

function ToolsBox({ off, canEdit, busy, onSave }: { off: string[]; canEdit: boolean; busy: boolean; onSave: (off: string[]) => void }) {
  const [draft, setDraft] = useState<string[]>(off);
  const changed = [...draft].sort().join() !== [...off].sort().join();
  const on = SHOP_TOOLS.filter((t) => !draft.includes(t.id)).length;
  return (
    <section className="card">
      <div className="row between">
        <h3 style={{ margin: 0 }}>Scan and PDF tools</h3>
        <span className={`tag ${on ? "good" : "warn"}`}>{on} of {SHOP_TOOLS.length} on</span>
      </div>
      <p className="muted">Tick the tools this shop may use.</p>
      <div className="grid">
        {SHOP_TOOLS.map((t) => (
          <label className="check" key={t.id}>
            <input type="checkbox" disabled={!canEdit} checked={!draft.includes(t.id)} onChange={(e) => setDraft(e.target.checked ? draft.filter((x) => x !== t.id) : [...draft, t.id])} />
            {t.title}
          </label>
        ))}
      </div>
      {canEdit && (
        <div className="row" style={{ marginTop: ".8rem" }}>
          <button disabled={busy || !changed} onClick={() => onSave(draft)}>Save tools</button>
          <button type="button" className="ghost" onClick={() => setDraft([])}>All on</button>
          <button type="button" className="ghost" onClick={() => setDraft(SHOP_TOOLS.map((t) => t.id))}>All off</button>
        </div>
      )}
    </section>
  );
}

function EditShop({ shop, busy, onSave, onCancel }: { shop: any; busy: boolean; onSave: (body: unknown) => void; onCancel: () => void }) {
  const plans = useLoad<any[]>("/public/plans");
  const [f, setF] = useState(details(shop));
  const field = (key: keyof typeof f, label: string) => (
    <label>{label}<input value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} required /></label>
  );
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); onSave(f); }}>
      <h3>Edit details</h3>
      <div className="grid">
        {field("name", "Shop name")}
        {field("ownerName", "Owner name")}
        {field("email", "Owner's email (used to sign in)")}
        {field("phone", "Mobile / WhatsApp")}
        {field("city", "City")}
        {field("address", "Address")}
        <label>Plan
          <select value={f.planId} onChange={(e) => setF({ ...f, planId: e.target.value })}>
            {(plans.data ?? [{ id: shop.plan_id, name: shop.plan }]).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>Billing
          <select value={f.billingCycle} onChange={(e) => setF({ ...f, billingCycle: e.target.value })}>
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
          </select>
        </label>
      </div>
      <p className="muted">The shop&apos;s QR address stays the same. A new plan changes any unpaid invoice to the new price.</p>
      <div className="row">
        <button disabled={busy}>Save changes</button>
        <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
