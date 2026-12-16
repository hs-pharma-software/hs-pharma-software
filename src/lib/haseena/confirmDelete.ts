/** Deleting: hold the button for a second, then there are five seconds to
 * Undo. Nothing is changed until those seconds are over, so Undo is exact. */

import { notify } from "../notify";

export const HOLD_MS = 1000;
export const UNDO_MS = 5000;

export interface DeleteAsk {
  id: number;
  message: string;
  /** The word on the button: Delete, Remove, Cancel... */
  action: string;
  /** Ask for a reason, saved in the delete history. */
  withReason: boolean;
}
export interface PendingDelete { id: number; message: string; action: string }

interface State { asks: DeleteAsk[]; pending: PendingDelete[] }
let state: State = { asks: [], pending: [] };
let seq = 0;
let hosts = 0;
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };

const answers = new Map<number, (reason: string | null) => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

export const deleteState = () => state;
export function subscribeDeletes(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
/** The dialog on screen registers itself; without one the plain browser box is used. */
export function registerDeleteHost(): () => void {
  hosts++;
  return () => { hosts--; };
}

function settle(id: number, reason: string | null) {
  const answer = answers.get(id);
  answers.delete(id);
  clearTimeout(timers.get(id));
  timers.delete(id);
  set({ asks: state.asks.filter((a) => a.id !== id), pending: state.pending.filter((p) => p.id !== id) });
  answer?.(reason);
}

/** The button was held long enough: the Undo countdown starts. */
export function confirmHeld(id: number, reason: string, wait = UNDO_MS): void {
  const ask = state.asks.find((a) => a.id === id);
  if (!ask) return;
  set({ asks: state.asks.filter((a) => a.id !== id), pending: [...state.pending, { id, message: ask.message, action: ask.action }] });
  timers.set(id, setTimeout(() => settle(id, reason), wait));
}

/** Closed without deleting, or Undo pressed. */
export const cancelDelete = (id: number): void => settle(id, null);

/** Everything waiting is dropped (the login or business changed). */
export function cancelAllDeletes(): void {
  for (const id of [...answers.keys()]) settle(id, null);
}

function ask(message: string, action: string, withReason: boolean): Promise<string | null> {
  // The same deletion asked again while it is open or counting down is ignored,
  // so a record can never be deleted twice.
  if ([...state.asks, ...state.pending].some((x) => x.message === message)) {
    notify("That is already waiting to be deleted. Wait a few seconds, or press Undo.", "info");
    return Promise.resolve(null);
  }
  if (!hosts) {
    if (withReason) return Promise.resolve(window.prompt(`${message} Reason:`));
    return Promise.resolve(window.confirm(message) ? "" : null);
  }
  return new Promise((resolve) => {
    const id = ++seq;
    answers.set(id, resolve);
    set({ asks: [...state.asks, { id, message, action, withReason }] });
  });
}

/** True when the deletion should now be carried out. */
export const holdToDelete = (message: string, action = "Delete"): Promise<boolean> => ask(message, action, false).then((r) => r !== null);
/** The reason typed (may be empty), or null when nothing should be deleted. */
export const holdToDeleteWithReason = (message: string, action = "Delete"): Promise<string | null> => ask(message, action, true);
