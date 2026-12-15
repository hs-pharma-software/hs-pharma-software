"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import { Problem, useLoad } from "../../../ui/client.tsx";

const Slides = dynamic(() => import("../../../ui/office-slides.tsx"), { ssr: false, loading: () => <p className="muted">Opening Mavin Slides…</p> });

export default function SlidesPage() {
  const me = useLoad<any>("/shop/overview");
  useEffect(() => {
    if (me.error?.status === 401) location.href = "/login";
  }, [me.error]);
  const allowed = (me.data?.tenant?.office_apps ?? []).includes("slides");
  return (
    <>
      
      <main className="office-full">
        {me.error && me.error.status !== 401 && <Problem text={me.error.message} />}
        {me.data && !allowed && <Problem text="Mavin Slides is not switched on for your shop. Contact PrintLey support." />}
        {allowed && <Slides />}
      </main>
    </>
  );
}
