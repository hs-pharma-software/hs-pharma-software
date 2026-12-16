"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Field";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { FormError } from "@/components/ui/FormError";
import { Skeleton } from "@/components/haseena/Skeleton";
import { exportCsv } from "@/lib/csv";
import { duration, minutesBetween, turnaround, type TurnaroundRow } from "@/lib/labTime";
import { localDate, localDateTime } from "@/lib/localDate";
import { labTurnaroundData, TURNAROUND_LIMIT, type LabVisit, type TurnaroundData } from "@/lib/repo/lab";
import { isTauri } from "@/lib/platform";

const daysAgo = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return localDate(d); };

/** How long tests take, from registration to released report. */
export function TurnaroundReport() {
  const [from, setFrom] = useState(() => daysAgo(29));
  const [to, setTo] = useState(() => localDate());
  const [priority, setPriority] = useState<LabVisit["priority"] | "">("");
  const [data, setData] = useState<TurnaroundData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);

  useEffect(() => {
    if (!isTauri()) return;
    const n = ++asked.current;
    setData(null);
    setError(null);
    if (!from || !to || from > to) return setError("Choose a start date that is not after the end date.");
    labTurnaroundData({ from, to, priority })
      .then((d) => { if (n === asked.current) setData(d); })
      .catch((e) => { if (n === asked.current) setError(e instanceof Error ? e.message : String(e)); });
  }, [from, to, priority]);

  const report = useMemo(() => (data ? turnaround(data.released) : null), [data]);
  const time = (v: number | null) => <span className="whitespace-nowrap tabular-nums">{duration(v)}</span>;
  const columns: Column<TurnaroundRow & { id: string }>[] = [
    { header: "Test", render: (r) => <span className="font-medium">{r.name}</span> },
    { header: "Released", render: (r) => <span className="tabular-nums">{r.released}</span> },
    { header: "Median", render: (r) => <b>{time(r.median)}</b> },
    { header: "Average", render: (r) => time(r.average) },
    { header: "Longest", render: (r) => time(r.longest) },
    { header: "To sample", render: (r) => time(r.toSample) },
    { header: "Sample to release", render: (r) => time(r.toRelease) },
  ];
  const download = () => report && exportCsv(`lab-turnaround-${from}-to-${to}.csv`,
    ["Test", "Released", "Median (min)", "Average (min)", "Longest (min)", "Registration to sample (median min)", "Sample to release (median min)"],
    [...report.rows, report.all].map((r) => [r.name, r.released, r.median, r.average === null ? null : Math.round(r.average), r.longest, r.toSample, r.toRelease]));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-40"><Field label="Released from"><Input id="tat-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field></div>
        <div className="w-40"><Field label="To"><Input id="tat-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field></div>
        <div className="w-40"><Field label="Priority">
          <Select id="tat-priority" value={priority} onChange={(e) => setPriority(e.target.value as LabVisit["priority"] | "")}>
            <option value="">All</option><option value="routine">Routine</option><option value="urgent">Urgent</option><option value="stat">STAT</option>
          </Select>
        </Field></div>
        <Button onClick={download} disabled={!report?.rows.length}><Download size={14} />Download CSV</Button>
      </div>
      <FormError message={error} />
      {!data || !report ? (!error && <Skeleton rows={5} label="Working out the turnaround" />) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ["Tests released", String(report.all.released)],
              ["Median turnaround", duration(report.all.median)],
              ["Longest", duration(report.all.longest)],
              ["Still open now", data.open ? `${data.open}, oldest ${duration(minutesBetween(data.oldestOpen, localDateTime()))}` : "0"],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-white px-3 py-2.5 ring-1 ring-black/[0.05]">
                <p className="text-[11px] uppercase tracking-wide text-neutral-500">{label}</p>
                <p className="text-lg font-semibold tabular-nums text-neutral-900">{value}</p>
              </div>
            ))}
          </div>
          {data.cut && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">Only the latest {TURNAROUND_LIMIT.toLocaleString()} released tests are counted. Choose a shorter period for the whole figure.</p>}
          <DataTable columns={columns} rows={report.rows.map((r) => ({ ...r, id: r.name }))} emptyMessage="No tests were released in this period." />
          <p className="text-xs text-neutral-500">
            Turnaround is from the test&apos;s registration at reception to the pathologist&apos;s verification, for tests verified in the period (this computer&apos;s calendar).
            Median: half the tests took less. &quot;To sample&quot; is registration to sample collection; &quot;Sample to release&quot; includes entering and verifying the result.
            Cancelled tests are left out; a test with a missing time is counted but not timed.
          </p>
        </>
      )}
    </div>
  );
}
