/** The pages and quick actions the search offers: only what this business and
 * login can open. */
import { visibleNavFor } from "@/config/navFilter";
import type { Integration, NavChild } from "@/config/nav";
import { businessType } from "@/config/businessTypes";
import { canOpen } from "./search";
import { familyOf, type Family } from "./family";
import { score } from "./fuzzy";

export interface Command {
  id: string;
  title: string;
  sub: string;
  /** Other words people type for it. */
  words: string;
  /** Where it goes, or what it does. */
  href?: string;
  run?: "new-invoice" | "new-purchase" | "new-expense" | "new-order" | "calculator" | "dark" | "scan";
}

export function pageCommands(typeId: string, allowedModules: string[] | null, permissions: string[] | null, integrations: Partial<Record<Integration, boolean>>): Command[] {
  const out: Command[] = [];
  const seen = new Set<string>();
  const add = (title: string, href: string, section: string) => {
    const key = `${href}|${title}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ id: `page:${key}`, title, sub: section === title ? "Page" : section, words: section, href });
  };
  const walk = (children: NavChild[], section: string) => {
    for (const c of children) {
      if (c.onlyFor && !c.onlyFor.includes(typeId)) continue;
      if (c.children) walk(c.children, c.label);
      else add(c.label, c.href, section);
    }
  };
  for (const item of visibleNavFor(typeId, allowedModules, permissions, integrations)) {
    if (item.children?.length) walk(item.children, item.label);
    else add(item.label, item.href, item.label);
  }
  return out;
}

const SALE: Record<Family, { title: string; href?: string; run?: Command["run"]; page: string } | null> = {
  retail: { title: "New sales invoice", run: "new-invoice", page: "/invoices" },
  distributor: { title: "New sales invoice", href: "/dist/invoices/new", page: "/dist/invoices" },
  electric: { title: "New sale", href: "/electric/sales/new", page: "/electric/sales" },
  restaurant: { title: "New order", href: "/restaurant", page: "/restaurant" },
  hospital: { title: "Reception: new patient or visit", href: "/hospital/reception", page: "/hospital/reception" },
  clinic: { title: "New appointment", href: "/clinic/appointments", page: "/clinic/appointments" },
  lab: { title: "Register a lab visit", href: "/lab/reception", page: "/lab/reception" },
  radiology: { title: "Register a scan", href: "/hospital/radiology", page: "/hospital/radiology" },
  banquet: { title: "New booking", href: "/banquet/bookings", page: "/banquet/bookings" },
};

export function actionCommands(typeId: string): Command[] {
  const family = familyOf(businessType(typeId).id);
  const out: Command[] = [];
  const add = (c: Command, page?: string) => { if (!page || canOpen(page)) out.push(c); };
  const sale = SALE[family];
  if (sale) add({ id: "act:sale", title: sale.title, sub: "Quick action", words: "sale bill invoice sell new", href: sale.href, run: sale.run }, sale.page);
  if (family === "retail") {
    add({ id: "act:purchase", title: "New purchase", sub: "Quick action", words: "buy stock receive purchase new", run: "new-purchase" }, "/purchases");
    add({ id: "act:order", title: "New order to a supplier", sub: "Quick action", words: "order supplier new", run: "new-order" }, "/orders");
  }
  add({ id: "act:expense", title: "Add an expense", sub: "Quick action", words: "expense payment new", run: "new-expense" }, "/expenses");
  add({ id: "act:scan", title: "Scan a barcode with the camera", sub: "Quick action", words: "camera barcode scan code", run: "scan" });
  add({ id: "act:calc", title: "Calculator", sub: "Quick action", words: "calculator add sum", run: "calculator" });
  add({ id: "act:dark", title: "Dark or light screen", sub: "Quick action", words: "dark mode light night theme colours", run: "dark" });
  return out;
}

/** Commands matching what was typed, best first. */
export function matchCommands(commands: Command[], query: string, limit: number): Command[] {
  return commands
    .map((c) => ({ c, s: Math.max(score(query, c.title), score(query, `${c.title} ${c.words}`) * 0.8) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.c);
}
