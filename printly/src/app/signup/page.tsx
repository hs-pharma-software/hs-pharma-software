"use client";

import { CircleCheckBig, CreditCard, Store, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { AuthAside } from "../../ui/aside.tsx";
import { api, Header, Problem, rupees, useAction, useLoad } from "../../ui/client.tsx";

const FIELDS: [string, string, string, string][] = [
  ["shopName", "Shop name", "text", "organization"],
  ["ownerName", "Your name", "text", "name"],
  ["phone", "Mobile / WhatsApp number", "tel", "tel"],
  ["email", "Email", "email", "email"],
  ["password", "Password (at least 8 characters)", "password", "new-password"],
  ["city", "City", "text", "address-level2"],
  ["province", "Province (optional)", "text", "address-level1"],
  ["address", "Shop address", "text", "street-address"],
];

export default function Signup() {
  const plans = useLoad<any[]>("/public/plans");
  const [form, setForm] = useState<Record<string, string>>({ planId: "starter", billingCycle: "monthly", printers: "1" });
  const [done, setDone] = useState<{ slug: string } | null>(null);
  const action = useAction();
  useEffect(() => {
    const plan = new URLSearchParams(location.search).get("plan");
    if (plan) setForm((f) => ({ ...f, planId: plan }));
  }, []);
  const set = (key: string, value: string) => setForm((f) => ({ ...f, [key]: value }));

  const input = ([key, label, type, auto]: [string, string, string, string]) => (
    <label key={key}>{label}
      <input type={type} autoComplete={auto} required={key !== "province"} value={form[key] ?? ""} onChange={(e) => set(key, e.target.value)} />
    </label>
  );
  const group = (...keys: string[]) => FIELDS.filter((f) => keys.includes(f[0])).map(input);

  if (done)
    return (
      <>
        <Header />
        <main className="wrap narrow center" style={{ paddingTop: "3rem" }}>
          <span className="icon-chip good"><CircleCheckBig size={26} aria-hidden /></span>
          <h1 style={{ marginTop: ".8rem" }}>Registration received</h1>
          <p className="muted">We check each shop and its first payment before the QR page opens. Sign in to see what is left to do.</p>
          <a className="button lg" href="/login">Sign in</a>
        </main>
      </>
    );

  return (
    <>
      <Header right={<a className="nav-link" href="/login">Shop sign in</a>} />
      <main className="auth">
        <AuthAside />
        <form onSubmit={(e) => { e.preventDefault(); void action.run(async () => setDone(await api("/auth/signup", { body: { ...form, printers: Number(form.printers) } }))); }}>
          <h1>Register your print shop</h1>
          <section className="card">
            <h2 className="form-title"><Store size={20} aria-hidden /> Your shop</h2>
            <div className="two">{group("shopName", "city", "province", "address")}</div>
          </section>
          <section className="card">
            <h2 className="form-title"><UserRound size={20} aria-hidden /> You</h2>
            <div className="two">{group("ownerName", "phone", "email", "password")}</div>
          </section>
          <section className="card">
            <h2 className="form-title"><CreditCard size={20} aria-hidden /> Plan</h2>
            <div className="two">
              <label>Plan
                <select value={form.planId} onChange={(e) => set("planId", e.target.value)}>
                  {plans.data?.map((p) => <option key={p.id} value={p.id}>{p.name}{p.monthly_paisa ? ` · ${rupees(p.monthly_paisa)} a month` : ""}</option>)}
                </select>
              </label>
              <label>Billing
                <select value={form.billingCycle} onChange={(e) => set("billingCycle", e.target.value)}>
                  <option value="monthly">Monthly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </label>
              <label>Number of printers
                <input type="number" min={1} max={100} required value={form.printers} onChange={(e) => set("printers", e.target.value)} />
              </label>
              <label>Referral code (optional)
                <input value={form.referralCode ?? ""} onChange={(e) => set("referralCode", e.target.value)} />
              </label>
            </div>
          </section>
          <Problem text={action.error} />
          <button className="wide button lg" disabled={action.busy}>{action.busy ? "Registering…" : "Register shop"}</button>
        </form>
      </main>
    </>
  );
}
