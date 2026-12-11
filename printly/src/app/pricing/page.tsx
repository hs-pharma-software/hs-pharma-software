"use client";

import { Header } from "../../ui/client.tsx";
import { Plans } from "../../ui/plans.tsx";

export default function Pricing() {
  return (
    <>
      <Header right={<><a className="nav-link" href="/login">Sign in</a><a className="button hide-sm" href="/signup">Register your shop</a></>} />
      <main className="wrap section">
        <h1 className="center">Simple monthly plans</h1>
        <p className="muted center" style={{ marginBottom: "1.8rem" }}>You set your own price per page.</p>
        <Plans />
      </main>
    </>
  );
}
