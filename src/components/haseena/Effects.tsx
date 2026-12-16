"use client";

import { useEffect } from "react";
import { watchSaveButtons } from "@/lib/haseena/saveWatch";
import { rememberPointer } from "@/lib/haseena/pointer";
import { DeleteHost } from "./DeleteHost";
import { cancelAllDeletes } from "@/lib/haseena/confirmDelete";
import { useAuthStore } from "@/store/authStore";

/** App-wide behaviour: save buttons report their result, dialogs know where
 * they were opened from, and deletions can be undone. */
export function Effects() {
  // Signing out or changing business drops any deletion still counting down.
  const who = useAuthStore((s) => `${s.currentUser?.id ?? ""}|${s.currentTenant?.id ?? ""}`);
  useEffect(() => () => cancelAllDeletes(), [who]);
  useEffect(() => {
    const down = (e: PointerEvent) => rememberPointer(e.clientX, e.clientY);
    document.addEventListener("pointerdown", down, true);
    const stop = watchSaveButtons();
    return () => { document.removeEventListener("pointerdown", down, true); stop(); };
  }, []);
  return <DeleteHost />;
}
