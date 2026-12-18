"use client";

/** Super Admin: premium campaigns. Name one, then set levels for customers and for shops:
 * how many friends (or customers) reach each level, and what that level unlocks. */
import { Crown, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, Problem, useAction, useLoad } from "./client.tsx";

type Level = { at: number; unlock: string[] };
type Unlock = { key: string; label: string; shops: boolean };

const when = (v: string | null) => (v ? new Date(v).toLocaleDateString("en-PK", { day: "numeric", month: "short", year: "numeric" }) : "no end date");

export function CampaignsAdmin({ role }: { role: string }) {
  const list = useLoad<{ campaigns: any[]; unlocks: Unlock[] }>("/admin/campaigns", 20_000);
  const canEdit = role === "operations";
  const [editing, setEditing] = useState<any | "new" | null>(null);
  const unlocks = list.data?.unlocks ?? [];
  if (editing && unlocks.length) return <CampaignForm campaign={editing === "new" ? null : editing} unlocks={unlocks} onDone={() => { setEditing(null); void list.reload(); }} />;
  const label = (k: string) => unlocks.find((u) => u.key === k)?.label.replace("PDF tool: ", "") ?? k;
  const show = (levels: Level[], who: string) => levels.map((l, i) => <div key={l.at}>Level {i + 1}: {l.at} {who} → {l.unlock.length ? l.unlock.map(label).join(", ") : "nothing yet"}</div>);
  return (
    <>
      <section className="card">
        <h2 style={{ marginTop: 0 }}>Premium campaigns</h2>
        <p className="muted">
          Customers invite friends with their user ID; shops give customers the shop code to type when they sign up. Each level reached in a calendar month unlocks what you chose for it.
          Anyone above the top level carries the extra to next month, until the campaign ends. You can also mark any customer or shop premium by hand, with no task. One campaign runs at a time.
        </p>
        {canEdit && <button onClick={() => setEditing("new")}>New campaign</button>}
      </section>
      <Problem text={list.error?.message ?? ""} />
      {list.data?.campaigns.length === 0 && <p className="muted">No campaign yet.</p>}
      {list.data?.campaigns.map((c) => (
        <section className="card" key={c.id}>
          <div className="row between">
            <h3 style={{ margin: 0 }}><Crown size={18} aria-hidden /> {c.name}</h3>
            <span className={`tag ${c.active ? "good" : ""}`}>{c.active ? "Running" : "Stopped"}</span>
          </div>
          <p className="muted">Ends: {when(c.ends_at)} · A friend counts {c.count_when === "signup" ? "when they sign up" : "after their first paid print"}.</p>
          <div className="grid">
            <div><b>Customers</b>{show(c.customer_levels, "friends")}</div>
            <div><b>Shops</b>{show(c.shop_levels, "customers")}</div>
          </div>
          {canEdit && <button style={{ marginTop: ".7rem" }} onClick={() => setEditing(c)}>Edit</button>}
        </section>
      ))}
    </>
  );
}

function LevelEditor({ title, who, levels, setLevels, options }: { title: string; who: string; levels: Level[]; setLevels: (l: Level[]) => void; options: Unlock[] }) {
  const change = (i: number, patch: Partial<Level>) => setLevels(levels.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  const toggle = (i: number, key: string) => change(i, { unlock: levels[i].unlock.includes(key) ? levels[i].unlock.filter((k) => k !== key) : [...levels[i].unlock, key] });
  return (
    <fieldset className="card" style={{ marginBottom: ".8rem" }}>
      <legend><b>{title}</b></legend>
      {levels.map((l, i) => (
        <div key={i} className="card" style={{ background: "var(--soft)" }}>
          <div className="row between">
            <label style={{ flex: 1 }}>Level {i + 1}: reached at this many {who} in a month
              <input type="number" min={1} value={l.at || ""} onChange={(e) => change(i, { at: Number(e.target.value) })} />
            </label>
            {levels.length > 1 && <button type="button" className="ghost" aria-label={`Remove level ${i + 1}`} onClick={() => setLevels(levels.filter((_, n) => n !== i))}><Trash2 size={18} aria-hidden /></button>}
          </div>
          <div className="muted">What it unlocks</div>
          <div className="row" style={{ flexWrap: "wrap", gap: ".3rem .9rem" }}>
            {options.map((o) => (
              <label key={o.key} className="row" style={{ gap: ".35rem" }}><input type="checkbox" checked={l.unlock.includes(o.key)} onChange={() => toggle(i, o.key)} />{o.label.replace("PDF tool: ", "")}</label>
            ))}
          </div>
        </div>
      ))}
      <button type="button" className="ghost" onClick={() => setLevels([...levels, { at: (levels.at(-1)?.at ?? 0) + 10, unlock: [] }])}><Plus size={18} aria-hidden />Add a level</button>
      <p className="muted" style={{ marginBottom: 0 }}>At the top level, anyone more they bring counts for next month.</p>
    </fieldset>
  );
}

export function CampaignForm({ campaign, unlocks, onDone }: { campaign: any | null; unlocks: Unlock[]; onDone: () => void }) {
  const action = useAction();
  const [name, setName] = useState(campaign?.name ?? "");
  const [customerLevels, setCustomerLevels] = useState<Level[]>(campaign?.customer_levels ?? [{ at: 10, unlock: ["no_logo", "gold"] }]);
  const [shopLevels, setShopLevels] = useState<Level[]>(campaign?.shop_levels ?? [{ at: 10, unlock: ["no_logo", "gold"] }]);
  const [countWhen, setCountWhen] = useState(campaign?.count_when ?? "signup");
  const [endsAt, setEndsAt] = useState<string>(campaign?.ends_at ? String(campaign.ends_at).slice(0, 10) : "");
  const [active, setActive] = useState(campaign?.active ?? true);
  const save = () => action.run(async () => {
    await api(campaign ? `/admin/campaigns/${campaign.id}` : "/admin/campaigns", { body: { name, customerLevels, shopLevels, countWhen, active, endsAt: endsAt || null } });
    onDone();
  });
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <section className="card">
        <h2 style={{ marginTop: 0 }}>{campaign ? "Edit campaign" : "New campaign"}</h2>
        <label>Campaign name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required /></label>
        <label>Campaign ends on (leave empty for no end date)<input type="date" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></label>
        <label>A friend counts
          <select value={countWhen} onChange={(e) => setCountWhen(e.target.value)}>
            <option value="signup">when they sign up</option>
            <option value="first_print">after their first paid print</option>
          </select>
        </label>
        <label className="row"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Running now (starting this stops any other campaign)</label>
      </section>
      <LevelEditor title="Customers: friends invited" who="friends" levels={customerLevels} setLevels={setCustomerLevels} options={unlocks} />
      <LevelEditor title="Shops: customers brought" who="customers" levels={shopLevels} setLevels={setShopLevels} options={unlocks.filter((u) => u.shops)} />
      <Problem text={action.error} />
      <div className="row"><button disabled={action.busy}>Save</button><button type="button" className="ghost" onClick={onDone}>Cancel</button></div>
    </form>
  );
}
