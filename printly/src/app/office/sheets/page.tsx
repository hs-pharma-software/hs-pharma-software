"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import { Header, Problem, useLoad } from "../../../ui/client.tsx";

const Sheets = dynamic(() => import("../../../ui/office-sheets.tsx"), { ssr: false, loading: () => <p className="muted">Opening Mavin Sheets…</p> });

export default function SheetsPage() {
  const me = useLoad<any>("/shop/overview");
  useEffect(() => {
    if (me.error?.status === 401) location.href = "/login";
  }, [me.error]);
  const allowed = (me.data?.tenant?.office_apps ?? []).includes("sheets");
  return (
    <>
      <Header />
      <main className="wrap" style={{ maxWidth: "none" }}>
        {me.error && me.error.status !== 401 && <Problem text={me.error.message} />}
        {me.data && !allowed && <Problem text="Mavin Sheets is not switched on for your shop. Contact PrintLey support." />}
        {allowed && <Sheets />}
      </main>
    </>
  );
}
