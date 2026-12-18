"use client";

/** Super Admin: customer accounts. Contact details, money and orders; never a customer's files. */
import { ArrowLeft, KeyRound, Pencil, Search } from "lucide-react";
import { useState } from "react";
import { api, Problem, rupees, useAction, useLoad } from "./client.tsx";

const when = (value: string | null) => (value ? new Date(value).toLocaleDateString("en-PK", { day: "numeric", month: "short", year: "numeric" }) : "—");

export function CustomersAdmin({ role }: { role: string }) {
  const [search, setSearch] = useState("");
  const [typed, setTyped] = useState("");
  const [opened, setOpened] = useState<string | null>(null);
  const list = useLoad<any[]>(opened ? null : `/admin/customers?q=${encodeURIComponent(search)}`, 20_000);
  if (opened) return <CustomerDetail id={opened} role={role} onBack={() => { setOpened(null); void list.reload(); }} />;
  return (
    <>
      <form className="card row" onSubmit={(e) => { e.preventDefault(); setSearch(typed); }}>
        <label style={{ flex: 1 }}>Find a customer<input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Name, mobile number or PL-user ID" /></label>
        <button><Search size={18} aria-hidden />Search</button>
      </form>
      <Problem text={list.error?.message ?? ""} />
      {!list.data && !list.error && <div className="skeleton" />}
      {list.data?.length === 0 && <p className="muted">No customer found.</p>}
      {list.data?.map((c) => (
        <section className="card order" key={c.id}>
          <div className="row between">
            <strong>{c.name} · {c.public_id}</strong>
            <span className="row">
              {c.premium_at && <span className="tag good">Premium</span>}
              {c.paid && <span className="tag good">Paid customer</span>}
              {c.suspended_at && <span className="tag dot bad">Suspended</span>}
            </span>
          </div>
          <p className="muted">{c.phone} · joined {when(c.created_at)} · wallet {rupees(c.balance_paisa)}</p>
          <button className="ghost" onClick={() => { setOpened(c.id); window.scrollTo(0, 0); }}>Open details</button>
        </section>
      ))}
    </>
  );
}

function CustomerDetail({ id, role, onBack }: { id: string; role: string; onBack: () => void }) {
  const detail = useLoad<any>(`/admin/customers/${id}`);
  const action = useAction();
  const [editing, setEditing] = useState(false);
  const [given, setGiven] = useState<{ name: string; userId: string; password: string } | null>(null);
  const canEdit = role === "admin" || role === "operations";
  const c = detail.data;
  const back = <button className="ghost" onClick={onBack}><ArrowLeft size={18} aria-hidden />All customers</button>;
  if (!c) return <>{back}<Problem text={detail.error?.message ?? ""} /></>;
  const send = (path: string, body: unknown) => action.run(async () => { await api(path, { body }); await detail.reload(); });
  const suspend = () => {
    const note = prompt("Reason (kept in the record; the customer is told to contact support)");
    if (note) void send(`/admin/customers/${id}/decision`, { suspend: true, note });
  };
  return (
    <>
      {back}
      <Problem text={action.error} />
      <section className="card" style={{ marginTop: ".8rem" }}>
        <div className="row between">
          <h2 style={{ margin: 0 }}>{c.name}</h2>
          <span className="row">
            {c.premium_at && <span className="tag good">Premium</span>}
            {c.paid && <span className="tag good">Paid customer</span>}
            <span className={`tag dot ${c.suspended_at ? "bad" : "good"}`}>{c.suspended_at ? "Suspended" : "Active"}</span>
          </span>
        </div>
        <p className="muted">{c.public_id} · {c.phone} · joined {when(c.created_at)}</p>
        {c.suspended_at && <p className="muted">Suspended {when(c.suspended_at)}: {c.suspended_note}</p>}
        <div className="row">
          {canEdit && !c.premium_at && <button disabled={action.busy} onClick={() => confirm(`Make ${c.name} a premium customer? The PrintLey logo is left off the prints they make in the app.`) && void send(`/admin/customers/${id}/premium`, { premium: true })}>Mark premium</button>}
          {canEdit && c.premium_at && <button disabled={action.busy} onClick={() => void send(`/admin/customers/${id}/premium`, { premium: false })}>Remove premium</button>}
          {canEdit && !editing && <button onClick={() => setEditing(true)}><Pencil size={18} aria-hidden />Edit details</button>}
          {canEdit && !c.suspended_at && <button className="danger" disabled={action.busy} onClick={suspend}>Suspend account</button>}
          {canEdit && c.suspended_at && <button disabled={action.busy} onClick={() => void send(`/admin/customers/${id}/decision`, { suspend: false })}>Reactivate account</button>}
          <button className="ghost" disabled={action.busy} onClick={() => {
            if (!confirm(`Make a temporary password for ${c.name}? Check first that it is really them asking. They are signed out everywhere.`)) return;
            void action.run(async () => setGiven(await api(`/admin/customers/${id}/reset-password`, { body: {} })));
          }}><KeyRound size={18} aria-hidden />Reset password</button>
        </div>
        {given && <div className="note" role="status" style={{ marginTop: ".8rem" }}>Temporary password for {given.name} ({given.userId}): <strong style={{ letterSpacing: ".1em" }}>{given.password}</strong>. It is shown only once. Ask them to change it in the app under Settings.</div>}
      </section>

      {editing && (
        <EditCustomer customer={c} busy={action.busy} onCancel={() => setEditing(false)} onSave={async (body) => { if (await send(`/admin/customers/${id}`, body)) setEditing(false); }} />
      )}

      <div className="grid" style={{ marginBottom: ".9rem" }}>
        <div className="card"><h3>Wallet</h3><div className="big">{rupees(c.balancePaisa)}</div></div>
        <div className="card"><h3>Orders</h3><div className="big">{c.orders.total}</div><div className="muted">{rupees(c.orders.paid_paisa)} paid in all</div></div>
        <div className="card"><h3>Invites</h3><div className="big">{c.invited}</div><div className="muted">{c.invited_by ? `Joined through ${c.invited_by}` : "Joined on their own"}</div></div>
      </div>

      <section className="card scroll">
        <h3>Recent orders</h3>
        {c.recentOrders.length === 0 && <p className="muted">No orders yet.</p>}
        <table><tbody>
          {c.recentOrders.map((o: any, i: number) => (
            <tr key={i}><td>{when(o.created_at)}</td><td>{o.shop}</td><td>{rupees(o.total_paisa)}</td><td>{o.pay_method}</td><td><span className={`tag ${o.pay_state === "paid" ? "good" : "warn"}`}>{o.pay_state.replace("_", " ")}</span></td></tr>
          ))}
        </tbody></table>
      </section>
      <section className="card scroll">
        <h3>Wallet top-ups</h3>
        {c.topups.length === 0 && <p className="muted">None yet.</p>}
        <table><tbody>
          {c.topups.map((t: any, i: number) => (
            <tr key={i}><td>{when(t.created_at)}</td><td>{t.method}</td><td>{rupees(t.amount_paisa)}</td><td>{t.reference}</td><td><span className={`tag ${t.status === "approved" ? "good" : t.status === "pending" ? "warn" : "bad"}`}>{t.status}</span></td></tr>
          ))}
        </tbody></table>
      </section>
    </>
  );
}

function EditCustomer({ customer, busy, onSave, onCancel }: { customer: any; busy: boolean; onSave: (body: unknown) => void; onCancel: () => void }) {
  const [f, setF] = useState({ name: customer.name, phone: customer.phone });
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); onSave(f); }}>
      <h3>Edit details</h3>
      <div className="grid">
        <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
        <label>Mobile number<input value={f.phone} inputMode="tel" onChange={(e) => setF({ ...f, phone: e.target.value })} required /></label>
      </div>
      <p className="muted">The customer signs in with this number from now on. The user ID stays the same.</p>
      <div className="row">
        <button disabled={busy}>Save changes</button>
        <button type="button" className="ghost" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
