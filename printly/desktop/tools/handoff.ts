/** A finished file passed from one tool to the next (Merge → Organize, a link → Print a file). It is used once. */
let held: { to: string; name: string; bytes: Uint8Array } | null = null;

export function give(to: string, name: string, bytes: Uint8Array) {
  held = { to, name, bytes };
  location.hash = to;
}

export function take(to: string): { name: string; bytes: Uint8Array } | null {
  if (!held || held.to !== to) return null;
  const file = held;
  held = null;
  return file;
}
