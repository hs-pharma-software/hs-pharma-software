/** Every save button reports how it went: a spinner while it works, then a
 * green tick, or a shake when the form refuses. It watches the buttons from
 * outside, so every screen of every business gets the same behaviour. */

const SAVES = /\b(save|saving|update|add|create|post|confirm|pay|receive|collect|submit|send|close day|book|register|apply|issue|admit|discharge|transfer|approve)\b/i;

/** Whether a button's job is to save something. */
export function isSaveButton(label: string, type: string): boolean {
  return type === "submit" || SAVES.test(label);
}

const TICK = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg>';

function tickAt(rect: DOMRect) {
  const tick = document.createElement("div");
  tick.className = "hs-tick";
  tick.innerHTML = TICK;
  tick.style.left = `${Math.min(window.innerWidth - 22, Math.max(22, rect.left + rect.width / 2))}px`;
  tick.style.top = `${Math.min(window.innerHeight - 22, Math.max(22, rect.top))}px`;
  document.body.appendChild(tick);
  setTimeout(() => tick.remove(), 1150);
}

const busy = (b: HTMLButtonElement) => b.disabled || b.getAttribute("aria-busy") === "true";
/** Says it is working: marked busy, or worded "Saving…". A button that is only
 * greyed out may simply have nothing left to do (an emptied box). */
export const saysWorking = (label: string, ariaBusy: string | null): boolean => ariaBusy === "true" || /(…|\.\.\.)\s*$/.test(label.trim()) || /\b\w+ing\b\s*$/i.test(label.trim());

function watch(button: HTMLButtonElement) {
  if (button.dataset.watched) return;
  button.dataset.watched = "1";
  delete button.dataset.result;
  let working = false;
  /** It showed that it was saving (not merely greyed out). */
  let shown = false;
  let refused = false;
  let done = false;
  const rect = () => button.getBoundingClientRect();
  let place = rect();

  const finish = (result: "ok" | "bad" | null) => {
    if (done) return;
    done = true;
    observer.disconnect();
    clearTimeout(giveUp);
    clearTimeout(started);
    document.removeEventListener("input", typed, true);
    delete button.dataset.watched;
    delete button.dataset.saving;
    if (!result) return;
    if (result === "ok") tickAt(button.isConnected ? rect() : place);
    if (!button.isConnected) return;
    button.dataset.result = result;
    setTimeout(() => delete button.dataset.result, 700);
  };

  const check = () => {
    if (done) return;
    if (button.isConnected && busy(button)) {
      working = true;
      place = rect();
      if (saysWorking(button.textContent ?? "", button.getAttribute("aria-busy"))) {
        shown = true;
        button.dataset.saving = "1";
      }
      return;
    }
    // Finished, or the form closed: a moment for an error message to appear.
    if (working || (refused && button.isConnected)) {
      working = false;
      delete button.dataset.saving;
      setTimeout(() => finish(refused ? "bad" : "ok"), 90);
    } else if (!button.isConnected) finish(null);
  };

  // Typing again re-enables a greyed-out button: that is not a finished save.
  const typed = () => { if (working && !shown) finish(null); };
  document.addEventListener("input", typed, true);

  const observer = new MutationObserver((changes) => {
    for (const c of changes) {
      for (const n of c.addedNodes) {
        if (n instanceof Element && (n.matches('[role="alert"]') || n.querySelector('[role="alert"]'))) refused = true;
      }
    }
    check();
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["disabled", "aria-busy"] });
  // A click that starts no work (it only opened or changed something) is let go.
  const started = setTimeout(() => { check(); if (!working) finish(refused ? "bad" : null); }, 450);
  const giveUp = setTimeout(() => finish(null), 60_000);
  queueMicrotask(check);
}

/** Starts watching; returns how to stop. */
export function watchSaveButtons(): () => void {
  const onClick = (e: Event) => {
    const button = (e.target as Element | null)?.closest?.("button");
    if (!button || button.disabled) return;
    const label = `${button.textContent ?? ""} ${button.getAttribute("aria-label") ?? ""}`;
    // A button without a type inside a form submits it.
    const type = button.getAttribute("type") ?? (button.closest("form") ? "submit" : "button");
    if (isSaveButton(label, type)) watch(button);
  };
  document.addEventListener("click", onClick, true);
  return () => document.removeEventListener("click", onClick, true);
}
