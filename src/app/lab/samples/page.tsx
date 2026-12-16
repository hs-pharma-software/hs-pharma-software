"use client";

import { useEffect, useState } from "react";
import { ListChecks, PencilLine, Tag, TestTube } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { ResultWorkspace } from "@/components/clinic/ClinicWorklist";
import { ClinicReportModal } from "@/components/clinic/ClinicPrints";
import { ScanButton } from "@/components/haseena/CameraScanner";
import { VisitProgress, PRIORITY_CLS, Waiting, workRows } from "@/components/lab/labUi";
import { VisitSamplesModal } from "@/components/lab/VisitSamplesModal";
import { SampleLabelsModal } from "@/components/lab/SampleLabelsModal";
import { isTauri } from "@/lib/platform";
import { localStamp } from "@/lib/localDate";
import { collectSamples, findLabVisitByNo, getLabVisit, listLabVisits, type LabVisitDetail, type LabVisitRow } from "@/lib/repo/lab";
import type { ClinicWorkRow } from "@/lib/repo/clinicServices";
import { FormError } from "@/components/ui/FormError";
import { notify } from "@/lib/notify";

/** Technologist: samples to take and results to enter, visit by visit. A
 * result then waits for the pathologist. Scanning a sample label opens its visit. */
export default function LabSamplesPage() {
  const [rows, setRows] = useState<LabVisitRow[]>([]);
  const [term, setTerm] = useState("");
  const [working, setWorking] = useState<{ rows: ClinicWorkRow[]; start: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [visit, setVisit] = useState<string | null>(null);
  const [labels, setLabels] = useState<string | null>(null);
  const [report, setReport] = useState<string[] | null>(null);

  async function reload() {
    if (!isTauri()) return;
    try {
      setRows(await listLabVisits({ stage: "samples", term }));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  useEffect(() => {
    const t = setTimeout(() => void reload(), 250);
    return () => clearTimeout(t);
  }, [term]); // eslint-disable-line react-hooks/exhaustive-deps

  /** A scanned (or typed) visit number opens that visit, at whatever stage it is. */
  async function scanned(code: string) {
    try {
      const id = await findLabVisitByNo(code);
      if (!id) return notify(`No visit has the number ${code.trim()}.`, "error");
      setTerm("");
      setVisit(id);
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), "error");
    }
  }

  async function collect(v: LabVisitRow) {
    try {
      const d = await getLabVisit(v.id);
      await collectSamples(d.orders.filter((o) => o.status === "ordered").map((o) => o.id));
      await reload();
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
    }
  }

  function enterFor(d: LabVisitDetail) {
    const pending = workRows(d).filter((o) => o.status === "ordered" || o.status === "collected");
    if (pending.length) setWorking({ rows: pending, start: pending[0].id });
  }
  const enter = (v: LabVisitRow) => getLabVisit(v.id).then(enterFor).catch((e) => notify(e instanceof Error ? e.message : String(e), "error"));

  const icon = "rounded-full p-1.5 text-neutral-600 hover:bg-neutral-100";
  const columns: Column<LabVisitRow>[] = [
    {
      header: "Visit",
      render: (v) => (
        <span title={`Registered ${localStamp(v.created_at)}`}>
          <span className="font-mono text-xs">{v.visit_no}</span>
          {v.priority !== "routine" && <span className={`ml-1.5 text-xs font-semibold uppercase ${PRIORITY_CLS[v.priority] ?? ""}`}>{v.priority}</span>}
        </span>
      ),
    },
    { header: "Patient", render: (v) => <span><span className="font-medium">{v.patient_name}</span> <span className="text-xs text-neutral-500">{[v.mrn, v.gender].filter(Boolean).join(" · ")}</span></span> },
    { header: "Tests", render: (v) => <span title={v.test_names} className="inline-block max-w-[11rem] truncate align-bottom">{v.test_names}</span> },
    { header: "Waiting", render: (v) => <Waiting since={v.sample_wait} priority={v.priority} /> },
    { header: "Progress", render: (v) => <VisitProgress v={v} /> },
    {
      header: "",
      render: (v) => (
        <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
          <button type="button" title="Samples and times" aria-label="Samples and times" onClick={() => setVisit(v.id)} className={icon}><ListChecks size={15} /></button>
          <button type="button" title="Print sample labels" aria-label="Print sample labels" onClick={() => setLabels(v.id)} className={icon}><Tag size={15} /></button>
          {Number(v.ordered) > 0 && (
            <button type="button" title="Samples collected" aria-label="Samples collected" onClick={() => void collect(v)} className={icon}><TestTube size={15} /></button>
          )}
          <button type="button" title="Enter results" aria-label="Enter results" onClick={() => void enter(v)} className="rounded-full bg-neutral-900 p-1.5 text-white hover:bg-neutral-700"><PencilLine size={15} /></button>
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader title="Samples & Results" actions={<Button onClick={() => void reload()}>Refresh</Button>} />
      <div className="mb-3 flex max-w-md items-center gap-1.5">
        <Input id="ls-search" className="min-w-0 flex-1" value={term} onChange={(e) => setTerm(e.target.value)} autoFocus
          onKeyDown={(e) => { if (e.key === "Enter" && /^\s*LV-\d{8}-\d+\s*$/i.test(term)) { e.preventDefault(); void scanned(term); } }}
          placeholder="Scan a label, or search patient, MRN, mobile or visit…" />
        <ScanButton onCode={(code) => void scanned(code)} />
      </div>
      <FormError message={error} className="mb-2" />
      <DataTable columns={columns} rows={rows} onRowClick={(v) => void enter(v)} emptyMessage="No samples or results waiting. Visits registered at Reception appear here." />
      {visit && !working && (
        <VisitSamplesModal key={visit} visitId={visit} onClose={() => { setVisit(null); void reload(); }} onEnter={enterFor} onLabels={() => { setLabels(visit); setVisit(null); }} onReport={(ids) => { setReport(ids); setVisit(null); }} />
      )}
      {labels && <SampleLabelsModal visitId={labels} onClose={() => setLabels(null)} />}
      {report && <ClinicReportModal orderIds={report} onClose={() => setReport(null)} />}
      {working && (
        <ResultWorkspace kind="lab" rows={working.rows} startId={working.start} awaitVerification onClose={() => { setWorking(null); void reload(); }} />
      )}
    </div>
  );
}
