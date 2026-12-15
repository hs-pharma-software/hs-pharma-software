"use client";

import { useRef, useState } from "react";

export interface ChartData { labels: string[]; series: { name: string; values: number[] }[] }

const COLOURS = ["#6d28d9", "#0ea5e9", "#f59e0b", "#10b981", "#ef4444", "#ec4899", "#64748b", "#84cc16"];

/** The numbers picked on the sheet, as a chart. A first row of words names the series and a first column of words names the groups. */
export function chartFrom(rows: any[][]): ChartData | null {
  const grid = rows.map((r) => r.map((cell) => (cell?.v ?? cell?.m ?? null)));
  const isNum = (v: unknown) => v !== null && v !== "" && Number.isFinite(Number(v));
  if (!grid.length || !grid[0]?.length) return null;
  const headRow = grid.length > 1 && grid[0].some((v) => v !== null && !isNum(v));
  const headCol = grid[0].length > 1 && grid.slice(headRow ? 1 : 0).some((r) => r[0] !== null && !isNum(r[0]));
  const body = grid.slice(headRow ? 1 : 0);
  const cols = grid[0].length - (headCol ? 1 : 0);
  const series = Array.from({ length: cols }, (_, c) => ({
    name: headRow ? String(grid[0][c + (headCol ? 1 : 0)] ?? `Series ${c + 1}`) : `Series ${c + 1}`,
    values: body.map((r) => (isNum(r[c + (headCol ? 1 : 0)]) ? Number(r[c + (headCol ? 1 : 0)]) : 0)),
  })).filter((s) => s.values.some((v) => v !== 0));
  if (!series.length) return null;
  return { labels: body.map((r, i) => (headCol ? String(r[0] ?? "") : String(i + 1))), series };
}

export function SheetChart({ data, onClose }: { data: ChartData; onClose: () => void }) {
  const [kind, setKind] = useState<"bar" | "line" | "pie">("bar");
  const [title, setTitle] = useState("Chart");
  const svg = useRef<SVGSVGElement>(null);
  const W = 520, H = 300, L = 46, R = 12, T = 34, Bt = 46;
  const all = data.series.flatMap((s) => s.values);
  const max = Math.max(1, ...all), min = Math.min(0, ...all);
  const y = (v: number) => T + (H - T - Bt) * (1 - (v - min) / (max - min || 1));
  const n = data.labels.length;
  const x = (i: number) => L + ((W - L - R) * (i + 0.5)) / n;
  const ticks = Array.from({ length: 5 }, (_, i) => min + ((max - min) * i) / 4);

  const png = () => {
    const node = svg.current!;
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(node)], { type: "image/svg+xml" }));
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = W * 2; c.height = H * 2;
      const g = c.getContext("2d")!;
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => { const a = document.createElement("a"); a.href = URL.createObjectURL(b!); a.download = `${title || "chart"}.png`; a.click(); }, "image/png");
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  let pie: React.ReactNode = null;
  if (kind === "pie") {
    const s = data.series[0];
    const total = s.values.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    let a0 = -Math.PI / 2;
    pie = s.values.map((v, i) => {
      const a1 = a0 + (Math.max(0, v) / total) * Math.PI * 2;
      const big = a1 - a0 > Math.PI ? 1 : 0;
      const cx = 200, cy = 170, r = 110;
      const d = `M${cx},${cy} L${cx + r * Math.cos(a0)},${cy + r * Math.sin(a0)} A${r},${r} 0 ${big} 1 ${cx + r * Math.cos(a1)},${cy + r * Math.sin(a1)} Z`;
      a0 = a1;
      return <path key={i} d={d} fill={COLOURS[i % COLOURS.length]} stroke="#fff" />;
    });
  }

  return (
    <div className="sheet-chart" role="dialog" aria-label="Chart">
      <div className="row between">
        <div className="row">
          <select aria-label="Chart type" value={kind} onChange={(e) => setKind(e.target.value as any)}><option value="bar">Bars</option><option value="line">Lines</option><option value="pie">Pie</option></select>
          <input aria-label="Chart title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="row"><button onClick={png}>Save picture</button><button className="ghost" onClick={onClose}>Close</button></div>
      </div>
      <svg ref={svg} xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={title} style={{ background: "#fff" }} fontFamily="Arial, 'Noto Nastaliq Urdu', sans-serif" fontSize="11">
        <text x={W / 2} y={20} textAnchor="middle" fontSize="14" fontWeight="bold">{title}</text>
        {kind === "pie" ? (
          <>
            {pie}
            {data.labels.map((l, i) => <g key={i}><rect x={340} y={60 + i * 18} width={10} height={10} fill={COLOURS[i % COLOURS.length]} /><text x={356} y={69 + i * 18}>{l} ({data.series[0].values[i]})</text></g>)}
          </>
        ) : (
          <>
            {ticks.map((t, i) => <g key={i}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#ddd" /><text x={L - 6} y={y(t) + 4} textAnchor="end">{Math.round(t * 100) / 100}</text></g>)}
            {data.labels.map((l, i) => <text key={i} x={x(i)} y={H - Bt + 16} textAnchor="middle">{l.length > 12 ? `${l.slice(0, 11)}…` : l}</text>)}
            {kind === "bar" && data.series.map((s, si) => s.values.map((v, i) => {
              const group = ((W - L - R) / n) * 0.8, bw = group / data.series.length;
              return <rect key={`${si}-${i}`} x={x(i) - group / 2 + si * bw} y={Math.min(y(v), y(0))} width={bw - 1} height={Math.abs(y(v) - y(0))} fill={COLOURS[si % COLOURS.length]} />;
            }))}
            {kind === "line" && data.series.map((s, si) => (
              <g key={si}>
                <polyline fill="none" stroke={COLOURS[si % COLOURS.length]} strokeWidth="2" points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
                {s.values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="3" fill={COLOURS[si % COLOURS.length]} />)}
              </g>
            ))}
            {data.series.length > 1 && data.series.map((s, si) => <g key={si}><rect x={L + si * 110} y={H - 12} width={10} height={10} fill={COLOURS[si % COLOURS.length]} /><text x={L + si * 110 + 14} y={H - 3}>{s.name}</text></g>)}
          </>
        )}
      </svg>
    </div>
  );
}
