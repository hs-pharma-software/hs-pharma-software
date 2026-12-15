"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import { Problem, useLoad } from "../../../ui/client.tsx";

const Docs = dynamic(() => import("../../../ui/office-docs.tsx"), { ssr: false, loading: () => <p className="muted">Opening Mavin Docs…</p> });

export default function DocsPage() {
  const me = useLoad<any>("/shop/overview");
  useEffect(() => {
    if (me.error?.status === 401) location.href = "/login";
  }, [me.error]);
  const allowed = (me.data?.tenant?.office_apps ?? []).includes("docs");
  return (
    <>
      
      <main className="office-full">
        {me.error && me.error.status !== 401 && <Problem text={me.error.message} />}
        {me.data && !allowed && <Problem text="Mavin Docs is not switched on for your shop. Contact PrintLey support." />}
        {allowed && <Docs />}
      </main>
    </>
  );
}
