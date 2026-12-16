/** Each new feature once and only where it applies; the assistant gives no
 * medical advice to healthcare businesses and names its sources. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BUSINESS_TYPES } from "@/config/businessTypes";
import { visibleNavFor } from "@/config/navFilter";
import type { NavChild } from "@/config/nav";
import { suitsLoyalty } from "@/lib/haseena/features";
import { hasLoyalty } from "@/lib/haseena/loyalty";
import { instructions, withSources } from "@/lib/assistant";

function menu(typeId: string): NavChild[] {
  const out: NavChild[] = [];
  const walk = (children: NavChild[]) => children.forEach((c) => (c.children ? walk(c.children) : out.push(c)));
  for (const item of visibleNavFor(typeId, null, null)) walk(item.children ?? []);
  return out;
}

test("every business type: reminders, loyalty and reorder appear once at most", () => {
  for (const type of BUSINESS_TYPES) {
    const pages = menu(type.id);
    for (const label of ["Payment Reminders", "Loyalty Points", "Smart Reorder"]) {
      const found = pages.filter((p) => p.label === label).map((p) => p.href);
      assert.ok(found.length <= 1, `${type.id}: ${label} listed ${found.join(", ")}`);
    }
    const loyalty = pages.some((p) => p.label === "Loyalty Points");
    assert.equal(loyalty, suitsLoyalty(type.id), `${type.id}: loyalty in the menu`);
    assert.equal(hasLoyalty(type.id), suitsLoyalty(type.id), `${type.id}: loyalty on the screens`);
  }
});

test("restaurants use their own pages; contractors, patients and bookings have no loyalty", () => {
  const links = menu("restaurant").map((p) => p.href);
  assert.ok(links.includes("/restaurant/reminders") && links.includes("/restaurant/loyalty"));
  assert.ok(!links.includes("/customers/reminders") && !links.includes("/customers/loyalty"));
  assert.ok(menu("contractor").some((p) => p.href === "/customers/reminders"));
  for (const t of ["contractor", "hospital", "clinic", "lab", "radiology_center", "banquet_hall"]) assert.equal(suitsLoyalty(t), false, t);
});

test("healthcare businesses get no medical advice; pharmacies keep medicine information", () => {
  for (const t of ["hospital", "clinic", "lab", "radiology_center"]) {
    const text = instructions(t);
    assert.match(text, /Never give a diagnosis/, t);
    assert.doesNotMatch(text, /usual adult dosing|important interactions|general, well-established information/, t);
  }
  for (const t of ["retail_pharmacy", "medical_store", "hospital_pharmacy"]) {
    assert.match(instructions(t), /usual adult dosing/, t);
    assert.doesNotMatch(instructions(t), /Never give a diagnosis/, t);
  }
});

test("sources come from the lookups, each named once", () => {
  const lookups = ["Sales Rs 5\nSource: bills, 2027-01-01 to 2027-01-31.", "Top items\nSource: bills, 2027-01-01 to 2027-01-31.", "This login is not allowed to see that."];
  assert.equal(withSources("You sold Rs 5.", lookups), "You sold Rs 5.\n\nSource: bills, 2027-01-01 to 2027-01-31.");
  assert.equal(withSources("Hello.", ["no source here"]), "Hello.");
});
