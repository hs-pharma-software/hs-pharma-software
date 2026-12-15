"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import { Problem, useLoad } from "../../../ui/client.tsx";

const Pdf = dynamic(() => import("../../../ui/office-pdf.tsx"), { ssr: false, loading: () => <p className="muted">Opening Mavin PDF…</p> });

export default function PdfPage() {
  const me = useLoad<any>("/shop/overview");
  useEffect(() => {
    if (me.error?.status === 401) location.href = "/login";
  }, [me.error]);
  const allowed = (me.data?.tenant?.office_apps ?? []).includes("pdf");
  return (
    <>
      
      <main className="office-full">
        {me.error && me.error.status !== 401 && <Problem text={me.error.message} />}
        {me.data && !allowed && <Problem text="Mavin PDF is not switched on for your shop. Contact PrintLey support." />}
        {allowed && <Pdf />}
      </main>
    </>
  );
}
