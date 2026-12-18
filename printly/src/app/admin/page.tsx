"use client";

import { Activity, CreditCard, Crown, LogOut, RotateCcw, ScrollText, Store, Tags, Type, UsersRound, Wallet } from "lucide-react";
import { useEffect, useState } from "react";
import { CampaignsAdmin } from "../../ui/admin-campaigns.tsx";
import { CustomersAdmin } from "../../ui/admin-customers.tsx";
import { FontsAdmin } from "../../ui/admin-fonts.tsx";
import { AdminShop } from "../../ui/admin-shop.tsx";
import { GatewaysAdmin, WalletAdmin } from "../../ui/admin-money.tsx";
import { api, Header, Problem, rupees, useAction, useLoad } from "../../ui/client.tsx";

export default function Admin() {
  const me = useLoad<any>("/auth/me");
  const [tab, setTab] = useState<"shops" | "customers" | "campaigns" | "wallet" | "gateways" | "fonts" | "plans" | "recover" | "health" | "audit">("shops");
  const shops = useLoad<any[]>(me.data?.platformRole && tab === "shops" ? "/admin/shops" : null, 20_000);
  const plans = useLoad<any[]>(tab === "plans" ? "/public/plans" : null);
  const health = useLoad<any>(me.data?.platformRole && tab === "health" ? "/admin/health" : null, 20_000);
  const audit = useLoad<any[]>(me.data?.platformRole && tab === "audit" ? "/admin/audit" : null);
  const action = useAction();
  const [opened, setOpened] = useState<string | null>(null);

  useEffect(() => {
    if (me.error?.status === 401) location.href = "/login";
  }, [me.error]);

  const send = (path: string, body: unknown, after: () => void) => action.run(async () => { await api(path, { body }); after(); });
  const decide = (id: string, decision: string) => {
    const note = decision === "approved" ? "" : prompt("Reason (the shop will see it)");
    if (note !== null) void send(`/admin/shops/${id}/decision`, { decision, note }, shops.reload);
  };

  if (me.data && !me.data.platformRole) return <main className="wrap"><Problem text="This page is for PrintLey staff." /></main>;
  return (
    <>
      <Header right={<button className="ghost" onClick={async () => { await api("/auth/logout", { body: {} }); location.href = "/login"; }}><LogOut size={18} aria-hidden />Sign out</button>} />
      <main className="wrap">
        <h1>Super Admin</h1>
        <nav className="tabs" aria-label="Sections">
          {([["shops", "Shops", Store], ["customers", "Customers", UsersRound], ["campaigns", "Campaigns", Crown], ["wallet", "Wallet", Wallet], ["gateways", "Payment gateways", CreditCard], ["fonts", "Fonts", Type], ["plans", "Plans", Tags], ["recover", "Bring back a file", RotateCcw], ["health", "Printers & jobs", Activity], ["audit", "Audit log", ScrollText]] as const).map(([t, label, Icon]) => (
            <button key={t} aria-current={tab === t ? "page" : undefined} onClick={() => { setTab(t); setOpened(null); }}><Icon size={18} aria-hidden />{label}</button>
          ))}
        </nav>
        <Problem text={action.error || shops.error?.message || ""} />

        {tab === "shops" && opened && <AdminShop id={opened} role={me.data?.platformRole} onBack={() => { setOpened(null); void shops.reload(); }} />}
        {tab === "shops" && !opened && shops.data?.map((s) => (
          <section className={`card order${s.approval === "pending" ? " act" : ""}`} key={s.id}>
            <div className="row between">
              <strong>{s.name}</strong>
              <span className={`tag dot ${s.approval === "approved" ? "good" : s.approval === "pending" ? "warn" : "bad"}`}>{s.approval}</span>
            </div>
            <p className="muted">{s.owner} · {s.email} · {s.phone}<br />{s.address}, {s.city} · {s.plan} ({s.billing_cycle}) · /p/{s.slug}</p>
            <div className="row">
              <button className="ghost" onClick={() => { setOpened(s.id); window.scrollTo(0, 0); }}>Open details</button>
              {s.approval !== "approved" && <button onClick={() => decide(s.id, "approved")}>Approve</button>}
              {s.approval === "pending" && <button className="danger" onClick={() => decide(s.id, "rejected")}>Reject</button>}
              {s.approval === "approved" && <button className="danger" onClick={() => decide(s.id, "suspended")}>Suspend</button>}
              {s.invoice_status === "due" && (
                <button className="ghost" onClick={() => { const ref = prompt(`Payment reference for ${s.invoice_number} (${rupees(s.amount_paisa)})`); if (ref) void send(`/admin/invoices/${s.invoice_id}/paid`, { reference: ref }, shops.reload); }}>
                  Record payment of {rupees(s.amount_paisa)}
                </button>
              )}
              {s.invoice_status === "paid" && <span className="tag good">{s.invoice_number} paid</span>}
            </div>
          </section>
        ))}

        {tab === "campaigns" && me.data?.platformRole && <CampaignsAdmin role={me.data.platformRole} />}
        {tab === "customers" && me.data?.platformRole && <CustomersAdmin role={me.data.platformRole} />}
        {tab === "wallet" && me.data?.platformRole && <WalletAdmin />}
        {tab === "gateways" && me.data?.platformRole && <GatewaysAdmin />}
        {tab === "fonts" && me.data?.platformRole && <FontsAdmin />}

        {tab === "plans" && plans.data?.map((p) => <PlanForm key={p.id} plan={p} onSave={(body) => send(`/admin/plans/${p.id}`, body, plans.reload)} />)}

        {tab === "health" && health.data && (
          <>
            <div className="grid">
              <div className="card"><div className="muted">Jobs needing a person</div><div className="big">{health.data.jobs.attention}</div></div>
              <div className="card"><div className="muted">Failed jobs</div><div className="big">{health.data.jobs.failed}</div></div>
              <div className="card"><div className="muted">Waiting over 10 minutes</div><div className="big">{health.data.jobs.stuck}</div></div>
            </div>
            <section className="card scroll" style={{ marginTop: ".8rem" }}>
              <table><tbody>
                {health.data.agents.map((a: any) => (
                  <tr key={a.id}><td>{a.shop}</td><td>{a.name}</td><td>v{a.version}</td><td><span className={`tag ${a.online ? "good" : "bad"}`}>{a.online ? "Online" : "Offline"}</span></td></tr>
                ))}
              </tbody></table>
            </section>
          </>
        )}

        {tab === "recover" && me.data?.platformRole && <RecoverAdmin />}

        {tab === "audit" && (
          <section className="card scroll">
            <table><tbody>
              {audit.data?.map((a) => (
                <tr key={a.id}><td>{new Date(a.created_at).toLocaleString("en-PK")}</td><td>{a.shop ?? "Platform"}</td><td>{a.action}</td></tr>
              ))}
            </tbody></table>
          </section>
        )}
      </main>
    </>
  );
}

function PlanForm({ plan, onSave }: { plan: any; onSave: (body: unknown) => void }) {
  const [f, setF] = useState({ name: plan.name, monthly: plan.monthly_paisa / 100, yearly: plan.yearly_paisa / 100, maxPrinters: plan.max_printers, maxBranches: plan.max_branches, maxStaff: plan.max_staff });
  const field = (key: keyof typeof f, label: string, type = "number") => (
    <label>{label}<input type={type} value={f[key]} onChange={(e) => setF({ ...f, [key]: type === "number" ? Number(e.target.value) : e.target.value })} /></label>
  );
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); onSave({ name: f.name, monthlyPaisa: Math.round(f.monthly * 100), yearlyPaisa: Math.round(f.yearly * 100), maxPrinters: f.maxPrinters, maxBranches: f.maxBranches, maxStaff: f.maxStaff }); }}>
      <div className="grid">
        {field("name", "Plan name", "text")}
        {field("monthly", "Monthly (Rs)")}
        {field("yearly", "Yearly (Rs)")}
        {field("maxPrinters", "Printers (-1 = no limit)")}
        {field("maxBranches", "Branches")}
        {field("maxStaff", "Staff logins")}
      </div>
      <button>Save {plan.name}</button>
    </form>
  );
}

/** A printed file is kept out of reach for an hour. A shop that needs it again asks, and Super Admin brings it back here. */
function RecoverAdmin() {
  const list = useLoad<any[]>("/admin/recoverable", 20_000);
  const [done, setDone] = useState("");
  const act = useAction();
  const bring = async (id: string) => {
    setDone("");
    if (await act.run(() => api(`/admin/jobs/${id}/recover`, { body: {} }))) {
      setDone("Brought back. The shop will see it in its queue.");
      void list.reload();
    }
  };
  return (
    <section className="card scroll">
      <p>Printed files are kept private for one hour, then deleted for good. You never see the file, only the shop and the order code.</p>
      <Problem text={act.error || list.error?.message || ""} />
      {done && <p role="status">{done}</p>}
      {list.data?.length === 0 && <p>Nothing is being held right now.</p>}
      <table><tbody>
        {list.data?.map((r) => (
          <tr key={r.id}>
            <td>{r.shop}</td><td>{r.code}</td><td>Deleted at {new Date(r.holdUntil).toLocaleTimeString("en-PK")}</td>
            <td><button onClick={() => bring(r.id)}>Bring back</button></td>
          </tr>
        ))}
      </tbody></table>
    </section>
  );
}
