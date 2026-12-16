/** Every menu section has its own Material icon (a new section without one would show the spare icon). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { NAV } from "@/config/nav";
import { ADMIN_NAV } from "@/config/adminNav";
import { ADMIN_ICONS, SECTION_ICONS } from "@/config/navIcons";

test("every business menu section and Super Admin page has a Material icon", () => {
  assert.deepEqual([...new Set(NAV.map((n) => n.moduleKey))].filter((k) => !SECTION_ICONS[k]), []);
  assert.deepEqual(ADMIN_NAV.map((n) => n.href).filter((h) => !ADMIN_ICONS[h]), []);
  for (const { Icon, color } of [...Object.values(SECTION_ICONS), ...Object.values(ADMIN_ICONS)]) {
    assert.equal(typeof Icon, "function");
    assert.match(color, /^#[0-9a-f]{6}$/);
  }
});
