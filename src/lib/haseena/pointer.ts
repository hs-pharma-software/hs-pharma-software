/** Where the last click or tap was, so a dialog can grow out of it. */
let last: { x: number; y: number; at: number } | null = null;

export function rememberPointer(x: number, y: number): void {
  last = { x, y, at: Date.now() };
}

/** How far a dialog in the middle of the screen starts toward the click that
 * opened it (nothing when it was opened by the keyboard or much later). */
export function openingOffset(width: number, height: number, now = Date.now()): { x: number; y: number } {
  if (!last || now - last.at > 1500) return { x: 0, y: 24 };
  const toward = (v: number, mid: number) => Math.max(-90, Math.min(90, (v - mid) * 0.16));
  return { x: toward(last.x, width / 2), y: toward(last.y, height / 2) };
}
