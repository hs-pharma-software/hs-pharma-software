"use client";

import { useCallback, useEffect, useState } from "react";
import { FileText, PencilLine, Tag, TestTube } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { FormError } from "@/components/ui/FormError";
import { Skeleton } from "@/components/haseena/Skeleton";
import { PRIORITY_CLS } from "@/components/lab/labUi";
import { duration, minutesBetween } from "@/lib/labTime";
import { localDateTime, localStamp } from "@/lib/localDate";
import { collectSamples, getLabVisit, type LabVisitDetail } from "@/lib/repo/lab";
import type { ClinicOrder } from "@/lib/repo/clinicServices";

const STAGE: Record<string, { label: string; cls: string }> = {
  ordered: { label: "Sample due", cls: "bg-sky-100 text-sky-800" },
  collected: { label: "Result due", cls: "bg-amber-100 text-amber-800" },
  performed: { label: "To verify", cls: "bg-violet-100 text-violet-800" },
  reported: { label: "Released", cls: "bg-emerald-100 text-emerald-800" },
};

/** What an unreleased test has waited since its last recorded step; a released one, its whole time. */
function timeOf(o: ClinicOrder, now: string) {
  if (o.status === "reported") return `Took ${duration(minutesBetween(o.ordered_at, o.verified_at))}`;
  return `Waiting ${duration(minutesBetween(o.status === "ordered" ? o.ordered_at : o.collected_at ?? o.ordered_at, now))}`;
}

const by = (who: string | null | undefined, at: string | null | undefined) => (at ? <>{at}<span className="block text-xs text-neutral-500">{who ?? ""}</span></> : "—");

/** One visit's samples and tests (opened by scanning its label): where each
 * stands, who did what and when, and the next step. */
export function VisitSamplesModal({ visitId, onClose, onEnter, onLabels, onReport }: {
  visitId: string;
  onClose: () => void;
  onEnter: (d: LabVisitDetail) => void;
  onLabels: () => void;
  onReport: (orderIds: string[]) => void;
}) {
  const [d, setD] = useState<LabVisitDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => getLabVisit(visitId).then(setD).catch((e) => setError(e instanceof Error ? e.message : String(e))), [visitId]);
  useEffect(() => { void load(); }, [load]);

  const of = (status: string) => d?.orders.filter((o) => o.status === status) ?? [];
  const due = of("ordered"), released = of("reported");
  const toEnter = due.length + of("collected").length;
  const now = localDateTime();

  async function collect() {
    setBusy(true);
    setError(null);
    try {
      await collectSamples(due.map((o) => o.id));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={d ? `${d.visit.visit_no}: ${d.patient?.name ?? ""}` : "Lab visit"} onClose={onClose} width="max-w-3xl">
      <FormError message={error} className="mb-2" />
      {!d ? (!error && <Skeleton rows={4} label="Loading the visit" />) : (
        <>
          <p className="mb-3 text-sm text-neutral-600">
            {[d.patient?.mrn, d.patient?.gender, d.visit.referred_by && `Ref: ${d.visit.referred_by}`, `Registered ${localStamp(d.visit.created_at)}`].filter(Boolean).join(" · ")}
            {" · "}<span className={`text-xs font-semibold uppercase ${PRIORITY_CLS[d.visit.priority] ?? ""}`}>{d.visit.priority}</span>
          </p>
          <div className="max-h-[50vh] overflow-auto">
            <table className="w-full min-w-[32rem] text-sm">
              <thead>
                <tr className="border-b border-neutral-200 text-left text-xs text-neutral-500">
                  <th className="pb-1">Test</th><th className="pb-1">Stage</th><th className="pb-1">Sample collected</th><th className="pb-1">Verified</th><th className="pb-1">Time</th>
                </tr>
              </thead>
              <tbody>
                {d.orders.map((o) => (
                  <tr key={o.id} className="border-b border-neutral-100 align-top">
                    <td className="py-1.5 font-medium">{o.name}{o.pathologist_note && o.status !== "reported" && <span className="block text-xs text-amber-700">{o.pathologist_note}</span>}</td>
                    <td className="py-1.5"><span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STAGE[o.status]?.cls ?? "bg-neutral-100 text-neutral-700"}`}>{STAGE[o.status]?.label ?? o.status}</span></td>
                    <td className="py-1.5 tabular-nums">{by(o.collected_by, o.collected_at)}</td>
                    <td className="py-1.5 tabular-nums">{by(o.verified_by, o.verified_at)}</td>
                    <td className="py-1.5 whitespace-nowrap text-neutral-600">{timeOf(o, now)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-neutral-200 pt-3">
            <Button onClick={onLabels}><Tag size={14} />Print labels</Button>
            {released.length > 0 && <Button onClick={() => onReport(released.map((o) => o.id))}><FileText size={14} />Report</Button>}
            {toEnter > 0 && <Button onClick={() => onEnter(d)}><PencilLine size={14} />Enter results</Button>}
            {due.length > 0 && <Button variant="primary" loading={busy} disabled={busy} onClick={() => void collect()}><TestTube size={14} />Collect {due.length} sample{due.length === 1 ? "" : "s"}</Button>}
          </div>
        </>
      )}
    </Modal>
  );
}
