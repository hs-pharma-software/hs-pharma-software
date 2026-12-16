/** Save buttons, hold-to-delete and dark mode rules. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { isSaveButton, saysWorking } from "@/lib/haseena/saveWatch";
import { cancelDelete, confirmHeld, deleteState, holdToDelete, holdToDeleteWithReason, registerDeleteHost } from "@/lib/haseena/confirmDelete";
import { isDark } from "@/lib/haseena/themeMode";

test("which buttons report a save, and which show they are working", () => {
  assert.ok(isSaveButton("Save Invoice (F10)", "button"));
  assert.ok(isSaveButton("OK", "submit"));
  assert.ok(!isSaveButton("Close", "button"));
  assert.ok(saysWorking("Saving…", null));
  assert.ok(saysWorking("Loading...", null));
  assert.ok(saysWorking("Save", "true"));
  assert.ok(!saysWorking("Send", null));
  assert.ok(!saysWorking("Add", "false"));
});

test("nothing is deleted until the Undo time is over, and never twice", async () => {
  const off = registerDeleteHost();
  const first = holdToDelete("Delete bill 7?");
  const again = await holdToDelete("Delete bill 7?");
  assert.equal(again, false);
  assert.equal(deleteState().asks.length, 1);
  confirmHeld(deleteState().asks[0].id, "", 20);
  let settled = false;
  void first.then(() => { settled = true; });
  await Promise.resolve();
  assert.equal(settled, false);
  assert.equal(await first, true);
  assert.deepEqual([deleteState().asks.length, deleteState().pending.length], [0, 0]);

  // Undo during the countdown, and Keep in the dialog.
  const undone = holdToDeleteWithReason("Delete bill 8?");
  confirmHeld(deleteState().asks[0].id, "wrong", 10_000);
  cancelDelete(deleteState().pending[0].id);
  assert.equal(await undone, null);
  const kept = holdToDelete("Delete bill 9?");
  cancelDelete(deleteState().asks[0].id);
  assert.equal(await kept, false);
  const reason = holdToDeleteWithReason("Delete bill 10?");
  confirmHeld(deleteState().asks[0].id, "entered twice", 1);
  assert.equal(await reason, "entered twice");
  off();
});

test("dark mode: chosen, or following the device", () => {
  assert.equal(isDark("dark", false), true);
  assert.equal(isDark("light", true), false);
  assert.equal(isDark("system", true), true);
});
