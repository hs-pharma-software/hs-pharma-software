"use client";

import { Check } from "lucide-react";
import { Problem, rupees, useLoad } from "./client.tsx";

const limit = (n: number, one: string, many: string) => (n < 0 ? `Unlimited ${many}` : `${n} ${n === 1 ? one : many}`);
const FEATURES: Record<string, string> = {
  kiosk: "QR page for your shop", cash: "Cash at the counter", transfer: "Bank and wallet transfer", reports: "Daily earnings",
  duplex: "Double-sided printing", large_paper: "A3 and Legal paper", branches: "Several branches", roles: "Staff roles", api: "API access", branding: "Your own branding", sso: "Single sign-on",
};

/** The monthly plans, as the Super Admin has set them. */
export function Plans() {
  const { data, error } = useLoad<any[]>("/public/plans");
  return (
    <>
      <Problem text={error?.message ?? ""} />
      <div className="grid">
        {!data && !error && [1, 2, 3].map((i) => <div className="skeleton" style={{ height: 320 }} key={i} />)}
        {data?.map((p) => (
          <div className={`card plan${p.id === "growth" ? " popular" : ""}`} key={p.id}>
            {p.id === "growth" && <span className="ribbon">For a busy shop</span>}
            <h2>{p.name}</h2>
            {p.monthly_paisa ? (
              <>
                <div className="big">{rupees(p.monthly_paisa)}<span className="muted"> / month</span></div>
                <p className="muted">or {rupees(p.yearly_paisa)} a year</p>
              </>
            ) : (
              <>
                <div className="big">Talk to us</div>
                <p className="muted">for chains and institutions</p>
              </>
            )}
            <ul>
              {[limit(p.max_printers, "printer", "printers"), limit(p.max_branches, "branch", "branches"), limit(p.max_staff, "staff login", "staff logins"), ...p.features.map((f: string) => FEATURES[f]).filter(Boolean)].map((f: string) => (
                <li key={f}><Check size={18} aria-hidden />{f}</li>
              ))}
            </ul>
            <a className={`button wide${p.id === "growth" ? "" : " ghost"}`} href={`/signup?plan=${p.id}`}>Choose {p.name}</a>
          </div>
        ))}
      </div>
    </>
  );
}
