"use client";

import { useEffect, useState } from "react";
import { Star } from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { hasLoyalty, loadRules, members, type LoyaltyRules, type Member } from "@/lib/haseena/loyalty";

/** At the counter: the chosen customer's loyalty points, when the programme is on. */
export function LoyaltyNote({ customerId }: { customerId: string }) {
  const typeId = useAuthStore((s) => s.currentTenant?.businessType ?? "");
  const [found, setFound] = useState<{ member: Member; rules: LoyaltyRules } | null>(null);

  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFound(null);
    setFailed(false);
    if (!customerId || !hasLoyalty(typeId)) return;
    let live = true;
    void (async () => {
      const rules = await loadRules();
      if (!rules.on) return;
      const member = (await members(typeId, rules)).find((m) => m.id === customerId);
      if (live && member && member.points > 0) setFound({ member, rules });
    })().catch((e) => {
      console.error("Loyalty points", e);
      if (live) setFailed(true);
    });
    return () => { live = false; };
  }, [customerId, typeId]);

  if (failed) return <p role="status" className="mt-1 text-xs text-amber-700">Loyalty points could not be read.</p>;
  if (!found) return null;
  const { member, rules } = found;
  return (
    <p className="pop-in mt-1 flex items-center gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900">
      <Star size={13} fill="currentColor" className="shrink-0 text-amber-500" aria-hidden="true" />
      {member.points} loyalty points, worth Rs {Math.round(member.points * rules.pointValue).toLocaleString("en-PK")}
      {member.points < rules.minRedeem ? ` (usable from ${rules.minRedeem})` : ". Use them on the Loyalty Points page."}
    </p>
  );
}
