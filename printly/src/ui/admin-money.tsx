"use client";

/** Super Admin: the customer wallet, and the payment gateway credentials. */
import { useState } from "react";
import { api, Problem, rupees, useAction, useLoad } from "./client.tsx";

const ACCOUNTS: [string, string][] = [["jazzcash", "JazzCash"], ["easypaisa", "Easypaisa"], ["bank", "Bank"]];
const SOCIAL: [string, string][] = [["facebook", "Facebook"], ["instagram", "Instagram"], ["youtube", "YouTube"], ["tiktok", "TikTok"], ["whatsapp", "WhatsApp channel"]];

export function WalletAdmin() {
  const { data, error, reload } = useLoad<any>("/admin/wallet", 20_000);
  const action = useAction();
  const send = (path: string, body: unknown) => action.run(async () => { await api(path, { body }); await reload(); });
  if (!data) return <><Problem text={error?.message ?? ""} /><div className="skeleton" /></>;
  return (
    <>
      <Problem text={action.error} />
      <div className="grid">
        <div className="card"><div className="muted">Customers</div><div className="big">{data.customers}</div></div>
        <div className="card"><div className="muted">Money in wallets</div><div className="big">{rupees(data.heldPaisa)}</div></div>
        <div className="card"><div className="muted">Top-ups to check</div><div className="big">{data.pending.length}</div></div>
      </div>

      {data.pending.map((t: any) => (
        <section className="card order act" key={t.id}>
          <div className="row between"><strong>{t.name} · {t.public_id}</strong><span className="price">{rupees(t.amount_paisa)}</span></div>
          <p className="muted">{t.phone} · sent by {t.method} · transaction ID <strong>{t.reference}</strong></p>
          <div className="row">
            <button disabled={action.busy} onClick={() => confirm(`Is ${rupees(t.amount_paisa)} with ID ${t.reference} in your account?`) && send(`/admin/topups/${t.id}/decision`, { approve: true })}>Money received</button>
            <button className="danger" disabled={action.busy} onClick={() => send(`/admin/topups/${t.id}/decision`, { approve: false })}>Not received</button>
          </div>
        </section>
      ))}

      {data.owed.length > 0 && (
        <section className="card">
          <h2>Owed to shops</h2>
          {data.owed.map((o: any) => (
            <div className="row between" key={o.tenant_id}>
              <span>{o.name} · <strong>{rupees(o.owed_paisa)}</strong></span>
              <button className="ghost" disabled={action.busy} onClick={() => { const ref = prompt(`Payment reference for ${rupees(o.owed_paisa)} sent to ${o.name}`); if (ref) void send("/admin/settlements", { tenantId: o.tenant_id, amountPaisa: Number(o.owed_paisa), reference: ref }); }}>Record payment</button>
            </div>
          ))}
        </section>
      )}

      <ResetPassword />

      <WalletSettings settings={data.settings} reload={reload} />
    </>
  );
}

function ResetPassword() {
  const [phone, setPhone] = useState("");
  const [given, setGiven] = useState<{ name: string; userId: string; password: string } | null>(null);
  const action = useAction();
  return (
    <form
      className="card"
      onSubmit={(e) => {
        e.preventDefault();
        if (!confirm(`Reset the password for ${phone}? Check first that it is really the owner asking.`)) return;
        void action.run(async () => { setGiven(await api("/admin/customers/reset-password", { body: { phone } })); setPhone(""); });
      }}
    >
      <h2>Customer forgot their password</h2>
      <p className="muted">Check it is the owner of the number, for example by calling it. The temporary password is shown only once.</p>
      <Problem text={action.error} />
      {given && <div className="note" role="status"><span>{given.name} ({given.userId}): temporary password <strong style={{ letterSpacing: ".1em" }}>{given.password}</strong>. Ask them to change it in the app under Settings.</span></div>}
      <label>Customer&apos;s mobile number<input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="0300 1234567" required /></label>
      <button disabled={action.busy}>Make a temporary password</button>
    </form>
  );
}

function WalletSettings({ settings, reload }: { settings: any; reload: () => void }) {
  const [f, setF] = useState(() => ({ ...settings, invite: settings.inviteRewardPaisa / 100, follow: settings.followRewardPaisa / 100 }));
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const set = (patch: object) => { setSaved(false); setF({ ...f, ...patch }); };
  return (
    <form
      className="card"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run(async () => {
          await api("/admin/wallet/settings", { body: { enabled: f.enabled, accounts: f.accounts, social: f.social, inviteRewardPaisa: Math.round(f.invite * 100), followRewardPaisa: Math.round(f.follow * 100) } });
          setSaved(true);
          reload();
        });
      }}
    >
      <h2>Wallet settings</h2>
      <div className="note warn">Keeping customers&apos; money may need State Bank of Pakistan approval or a licensed partner. Get legal advice before switching this on for real customers.</div>
      <label className="check"><input type="checkbox" checked={f.enabled} onChange={(e) => set({ enabled: e.target.checked })} />Wallet is on for all customers</label>
      <h3>Accounts customers send money to</h3>
      {ACCOUNTS.map(([key, label]) => (
        <label key={key}>{label}<input value={f.accounts[key]} placeholder="Account title and number" maxLength={300} onChange={(e) => set({ accounts: { ...f.accounts, [key]: e.target.value } })} /></label>
      ))}
      <h3>Rewards (Rs, 0 turns one off)</h3>
      <div className="grid">
        <label>Invite a friend<input type="number" min="0" max="1000" value={f.invite} onChange={(e) => set({ invite: Number(e.target.value) })} /></label>
        <label>Follow a page<input type="number" min="0" max="1000" value={f.follow} onChange={(e) => set({ follow: Number(e.target.value) })} /></label>
      </div>
      <p className="muted">The invite reward is paid after the friend pays for a first print. A follow can&apos;t be checked, so it is paid once per page on the customer&apos;s tap.</p>
      <h3>Your social pages</h3>
      {SOCIAL.map(([key, label]) => (
        <label key={key}>{label}<input type="url" value={f.social[key]} placeholder="https://" onChange={(e) => set({ social: { ...f.social, [key]: e.target.value } })} /></label>
      ))}
      <Problem text={action.error} />
      <button disabled={action.busy}>{saved ? "Saved" : "Save wallet settings"}</button>
    </form>
  );
}

export function GatewaysAdmin() {
  const { data, error, reload } = useLoad<any[]>("/admin/gateways");
  return (
    <>
      <Problem text={error?.message ?? ""} />
      <div className="note">Enter each merchant account here. A gateway can go live once its connection has been built from that company&apos;s integration document; then customers see it and payments mark orders paid by themselves.</div>
      {data?.map((g) => <Gateway key={g.key} g={g} reload={reload} />)}
    </>
  );
}

function Gateway({ g, reload }: { g: any; reload: () => void }) {
  const [f, setF] = useState({ merchantId: g.merchantId, username: g.username, password: "", secretKey: "" });
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const field = (key: keyof typeof f, label: string, secret = false, has = false) => (
    <label>{label}
      <input type={secret ? "password" : "text"} autoComplete="off" value={f[key]} placeholder={has ? "Saved. Type to replace." : ""} onChange={(e) => { setSaved(false); setF({ ...f, [key]: e.target.value }); }} />
    </label>
  );
  const send = (body: object) => action.run(async () => { await api(`/admin/gateways/${g.key}`, { body }); await reload(); });
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); void send(f).then((ok) => { if (ok) { setSaved(true); setF({ ...f, password: "", secretKey: "" }); } }); }}>
      <div className="row between">
        <h2>{g.name}</h2>
        <span className={`tag dot ${g.live ? "good" : "warn"}`}>{g.live ? "Live" : g.connected ? "Ready, not live" : "Not connected yet"}</span>
      </div>
      <div className="grid">
        {field("merchantId", "Merchant ID")}
        {field("username", "API username")}
        {field("password", "API password", true, g.hasPassword)}
        {field("secretKey", "Secret key", true, g.hasSecretKey)}
      </div>
      <Problem text={action.error} />
      <div className="row">
        <button disabled={action.busy}>{saved ? "Saved" : "Save"}</button>
        <button type="button" className="ghost" disabled={action.busy || (!g.connected && !g.live)} onClick={() => send({ live: !g.live })}>{g.live ? "Take offline" : "Go live for all users"}</button>
      </div>
    </form>
  );
}
