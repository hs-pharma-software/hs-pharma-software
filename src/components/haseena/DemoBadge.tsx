/** Shown only by `npm run demo`, so invented data is never mistaken for real. */
export function DemoBadge() {
  if (process.env.NEXT_PUBLIC_MAVIN_DEMO !== "1") return null;
  return (
    <p className="pointer-events-none fixed bottom-1 left-1/2 z-[100] -translate-x-1/2 whitespace-nowrap rounded-full bg-fuchsia-700 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-white shadow-lg print:hidden">
      Demo data: nothing here is real
    </p>
  );
}
