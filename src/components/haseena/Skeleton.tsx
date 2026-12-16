/** Grey outlines of what is coming, in place of a bare "Loading…". Screen
 * readers still hear that it is loading. */
export function Skeleton({ rows = 4, label = "Loading", className = "" }: { rows?: number; label?: string; className?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={`w-full space-y-3 py-3 ${className}`}>
      {Array.from({ length: rows }, (_, k) => (
        <div key={k} aria-hidden="true" className="flex items-center gap-3">
          <span className="skeleton h-8 w-8 shrink-0 rounded-lg" />
          <span className="min-w-0 flex-1 space-y-2">
            <span className="skeleton block h-3 rounded-full" style={{ width: `${80 - ((k * 19) % 35)}%` }} />
            <span className="skeleton block h-2.5 rounded-full" style={{ width: `${55 - ((k * 13) % 25)}%` }} />
          </span>
          <span className="skeleton h-3 w-14 shrink-0 rounded-full" />
        </div>
      ))}
    </div>
  );
}
