"use client";

import { useEffect, useRef, useState } from "react";
import { Printer } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Field, Input, Select } from "@/components/ui/Field";
import { FormError } from "@/components/ui/FormError";
import { Skeleton } from "@/components/haseena/Skeleton";
import { code128Bars } from "@/lib/code128";
import { printDirect, printSize } from "@/lib/print";
import { localStamp } from "@/lib/localDate";
import { getLabVisit, labSampleLabels, type LabVisitDetail, type SampleLabel } from "@/lib/repo/lab";

type Stock = "label" | "a4";
const STOCK_KEY = "lab-label-paper";
/** One bar of the narrowest width on a label, in millimetres (two dots of a 203 dpi label printer). */
const MODULE_MM = 0.25;

function Barcode({ text }: { text: string }) {
  const { bars, width } = code128Bars(text);
  return (
    <svg viewBox={`0 0 ${width} 10`} preserveAspectRatio="none" shapeRendering="crispEdges" role="img" aria-label={`Barcode ${text}`}
      style={{ width: `${width * MODULE_MM}mm`, maxWidth: "100%", height: "9mm", display: "block", margin: "0 auto" }}>
      {bars.map(([x, w]) => <rect key={x} x={x} y={0} width={w} height={10} fill="#000" />)}
    </svg>
  );
}

/** Sample labels of a lab visit: one for each kind of sample, with the visit
 * number as a barcode that Samples & Results opens when scanned. */
export function SampleLabelsModal({ visitId, onClose }: { visitId: string; onClose: () => void }) {
  const [data, setData] = useState<{ d: LabVisitDetail; labels: SampleLabel[] } | null>(null);
  const [copies, setCopies] = useState("1");
  const [stock, setStock] = useState<Stock>(() => (typeof window !== "undefined" && localStorage.getItem(STOCK_KEY) === "a4" ? "a4" : "label"));
  const [printing, setPrinting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const area = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void Promise.all([getLabVisit(visitId), labSampleLabels(visitId)])
      .then(([d, labels]) => setData({ d, labels }))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [visitId]);

  const n = Math.min(10, Math.max(1, Math.round(Number(copies) || 1)));
  const sheet = data ? data.labels.flatMap((l) => Array.from({ length: n }, (_, i) => ({ ...l, key: `${l.sample}-${i}` }))) : [];

  async function print() {
    setPrinting(true);
    setError(null);
    try {
      if (stock === "a4") await printDirect("a4", area.current);
      else await printSize(50, 25, 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPrinting(false);
    }
  }

  return (
    <Modal title="Sample labels" onClose={onClose} width="max-w-lg">
      <style>{stock === "label" ? "@media print { @page { size: 50mm 25mm; margin: 0; } .lab-label { break-after: page; border: 0 !important; margin: 0 !important; } }" : "@media print { @page { size: A4; margin: 10mm; } }"}</style>
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <div className="min-w-[12rem] flex-1"><Field label="Paper">
          <Select id="lab-label-paper" value={stock} onChange={(e) => { const v = e.target.value as Stock; setStock(v); localStorage.setItem(STOCK_KEY, v); }}>
            <option value="label">Label printer, 50 × 25 mm</option>
            <option value="a4">A4 sheet, labels to cut</option>
          </Select>
        </Field></div>
        <div className="w-28"><Field label="Of each"><Input id="lab-label-copies" type="number" min="1" max="10" value={copies} onChange={(e) => setCopies(e.target.value)} /></Field></div>
      </div>
      <FormError message={error} className="mt-2 print:hidden" />
      {!data ? (!error && <Skeleton rows={3} label="Preparing the labels" />) : (
        <div className="mt-3 max-h-[50vh] overflow-auto rounded-xl bg-neutral-100 p-3 print:m-0 print:max-h-none print:overflow-visible print:bg-white print:p-0">
          <div ref={area} className={`print-area flex flex-wrap justify-center gap-2 ${stock === "label" ? "print:block" : "print:justify-start print:gap-[3mm]"}`}>
            {sheet.map((l) => (
              // Always black on white: a scanner reads the paper, whatever the screen's theme.
              <div key={l.key} className="lab-label overflow-hidden" style={{ width: "50mm", height: "25mm", padding: "0.8mm 0.5mm", background: "#fff", color: "#000", border: "1px solid #ccc", fontFamily: "Arial, sans-serif", lineHeight: 1.15 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "1mm", fontSize: "8pt", fontWeight: 700, whiteSpace: "nowrap" }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{data.d.patient?.name ?? ""}</span>
                  {data.d.visit.priority !== "routine" && <span style={{ textTransform: "uppercase" }}>{data.d.visit.priority}</span>}
                </div>
                <Barcode text={data.d.visit.visit_no} />
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: "6.5pt", fontFamily: "monospace", whiteSpace: "nowrap" }}>
                  <span>{data.d.visit.visit_no}</span><span>{data.d.patient?.mrn ?? ""}</span>
                </div>
                <div style={{ fontSize: "7pt", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}><b>{l.sample}</b>: {l.tests.join(", ")}</div>
                <div style={{ fontSize: "6pt" }}>{localStamp(data.d.visit.created_at)}{data.d.patient?.gender ? ` · ${data.d.patient.gender}` : ""}</div>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="mt-4 flex justify-end gap-2 border-t border-neutral-200 pt-3 print:hidden">
        <Button onClick={onClose}>Close</Button>
        <Button variant="primary" loading={printing} disabled={printing || !sheet.length} onClick={() => void print()}><Printer size={14} />Print {sheet.length || ""} label{sheet.length === 1 ? "" : "s"}</Button>
      </div>
    </Modal>
  );
}
