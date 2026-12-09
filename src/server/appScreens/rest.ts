/** The restaurant's setup and office pages as the Android app's own screens
 * (daily work has its own screens, src/server/appRest.ts). The website's store
 * does every read and save. */
import { REST_SETTINGS, RestError, type RestAction, type RestaurantStore } from "../../lib/restaurant/store.ts";
import type { DealComponent, PriceOption } from "../../lib/restaurant/engine.ts";
import { HttpError } from "../db";
import { contextOf, storeOver } from "../appRest";
import * as pra from "../pra/service";
import { BUSINESS_TIMEZONE } from "../subSupers";
import type { Module, ScreenEnv } from "./engine";
import { dmy, more, num, numOrNull, options, pick, rs, shown, str, strOrNull, type Action, type Field, type Page, type Section, type Values } from "./types";

interface S {
  store: RestaurantStore;
  env: ScreenEnv;
  can: (a: RestAction) => boolean;
  today: string;
}

const join = (...parts: (string | number | null | undefined | false)[]) => parts.filter(Boolean).join(" · ");
const dayOf = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const daysAgo = (n: number) => dayOf(new Date(Date.now() - n * 864e5));
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-GB", { timeZone: BUSINESS_TIMEZONE, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
const flag = (v: unknown) => (v === false ? 0 : 1);
const lines = (v: unknown) => (Array.isArray(v) ? (v as Values[]) : []);
const options2 = (v: unknown): PriceOption[] => lines(v).filter((l) => str(l.name)).map((l) => ({ name: str(l.name), price: num(l.price) }));
const priceRows = (key: string, label: string, value: PriceOption[], help: string): Field => ({
  key, label, type: "rows", value, help,
  columns: [{ key: "name", label: "Name", type: "text" }, { key: "price", label: "Price", type: "number" }],
});
const activePill = (on: unknown, off = "Off") => (on ? undefined : { text: off, tone: "muted" as const });

type Category = Awaited<ReturnType<RestaurantStore["listCategories"]>>[number];
type Dish = Awaited<ReturnType<RestaurantStore["listMenuItems"]>>[number];

// ── Menu ──

const categoryFields = (c: Category | null): Field[] => [
  { key: "name", label: "Name", type: "text", value: c?.name ?? "", required: true },
  { key: "description", label: "Description", type: "text", value: c?.description ?? "" },
  { key: "avail_from", label: "Available from (optional)", type: "time", value: c?.avail_from ?? "" },
  { key: "avail_to", label: "Available to", type: "time", value: c?.avail_to ?? "" },
  { key: "is_active", label: "Shown on the POS", type: "switch", value: c ? c.is_active !== 0 : true },
];
const categoryInput = (v: Values) => ({
  name: str(v.name), description: strOrNull(v.description), avail_from: strOrNull(v.avail_from), avail_to: strOrNull(v.avail_to), is_active: flag(v.is_active),
});

async function categoryOf(s: S, id: unknown) {
  const c = (await s.store.listCategories(true)).find((k) => k.id === id);
  if (!c) throw new HttpError(404, "Category not found.");
  return c;
}

const menuCategories: Page<S> = {
  menu: "/restaurant/menu",
  async view(s) {
    const rows = await s.store.listCategories(true);
    const manage = s.can("rest.menu");
    return {
      title: "Menu Categories",
      actions: manage ? [{ label: "Add category", icon: "add", op: "add", fields: categoryFields(null) }] : [],
      sections: [{
        empty: "Add categories such as Starters, BBQ, Burgers, Pizza, Drinks.",
        rows: rows.map((c, i) => ({
          title: c.name,
          detail: join(c.description, c.avail_from && c.avail_to && `${c.avail_from} to ${c.avail_to}`),
          pill: activePill(c.is_active),
          open: { page: "/restaurant/menu", params: { category: c.id } },
          actions: manage
            ? [
                { label: "Edit", icon: "edit" as const, op: "edit", args: { id: c.id }, fields: categoryFields(c) },
                ...(i > 0 ? [{ label: "Move up", op: "move", args: { id: c.id, by: -1 } }] : []),
                ...(i < rows.length - 1 ? [{ label: "Move down", op: "move", args: { id: c.id, by: 1 } }] : []),
                { label: "Delete", icon: "delete" as const, danger: true, op: "delete", args: { id: c.id }, confirm: `Delete the category "${c.name}"? Its dishes stay, without a category.` },
              ]
            : [],
        })),
      }],
    };
  },
  ops: {
    add: { once: "rest_categories", async run(s, _a, v) { await s.store.saveCategory({ ...categoryInput(v), sort_order: (await s.store.listCategories(true)).length }); } },
    edit: { async run(s, a, v) { await s.store.saveCategory({ ...(await categoryOf(s, a.id)), ...categoryInput(v) }); } },
    delete: { async run(s, a) { await s.store.deleteCategory(str(a.id)); return { message: "Category deleted." }; } },
    move: {
      async run(s, a) {
        const ids = (await s.store.listCategories(true)).map((c) => c.id);
        const i = ids.indexOf(str(a.id));
        const j = i + (Number(a.by) < 0 ? -1 : 1);
        if (i < 0 || j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        await s.store.reorderCategories(ids);
      },
    },
  },
};

async function dishFields(s: S, m: Dish | null, categoryId = ""): Promise<Field[]> {
  const categories = await s.store.listCategories(true);
  const ingredients = await s.store.listIngredients();
  const stations = ((await s.store.settings.get(REST_SETTINGS.stations)) ?? "Kitchen,Grill,BBQ,Fryer,Pizza,Drinks").split(",").map((x) => x.trim()).filter(Boolean);
  const recipe = m ? await s.store.getRecipe(m.id) : [];
  return [
    { key: "code", label: "Item code", type: "text", value: m?.code ?? "", required: true },
    { key: "name", label: "Dish name", type: "text", value: m?.name ?? "", required: true },
    { key: "category_id", label: "Category", type: "choice", value: m?.category_id ?? categoryId, options: options(categories, "No category") },
    { key: "price", label: "Price (dine-in)", type: "number", value: m?.price ?? "", required: true },
    { key: "takeaway_price", label: "Takeaway / delivery price", type: "number", value: m?.takeaway_price ?? "" },
    { key: "description", label: "Description", type: "text", value: m?.description ?? "" },
    { key: "station", label: "Kitchen station", type: "choice", value: m?.station ?? "", options: [{ value: "", label: "Kitchen" }, ...stations.filter((x) => x !== "Kitchen").map((x) => ({ value: x, label: x }))] },
    { key: "prep_minutes", label: "Preparation time (minutes)", type: "number", value: m?.prep_minutes ?? "" },
    { key: "is_available", label: "Available", type: "switch", value: m ? m.is_available !== 0 : true },
    { key: "tax_exempt", label: "Tax exempt", type: "switch", value: !!m?.tax_exempt },
    priceRows("variants", "Sizes", (m?.variants as unknown as PriceOption[]) ?? [], "A size replaces the dish's price."),
    priceRows("modifiers", "Add-ons", (m?.modifiers as unknown as PriceOption[]) ?? [], "An add-on is added to the price."),
    ...(ingredients.length
      ? [{
          key: "recipe", label: "Recipe (per portion)", type: "rows" as const, help: "Ingredient stock goes down when the dish is sent to the kitchen.",
          value: recipe.map((r) => ({ ingredient_id: r.ingredient_id, qty: r.qty })),
          columns: [
            { key: "ingredient_id", label: "Ingredient", type: "choice" as const, options: ingredients.map((g) => ({ value: g.id, label: `${g.name} (${g.unit})` })) },
            { key: "qty", label: "Quantity", type: "number" as const },
          ],
        }]
      : []),
  ];
}

async function saveDish(s: S, before: Dish | null, v: Values) {
  const row = await s.store.saveMenuItem({
    ...(before ?? {}),
    code: str(v.code), name: str(v.name), category_id: strOrNull(v.category_id), price: str(v.price) === "" ? NaN : Number(v.price),
    takeaway_price: numOrNull(v.takeaway_price), description: strOrNull(v.description), station: strOrNull(v.station), prep_minutes: num(v.prep_minutes) || null,
    is_available: flag(v.is_available), tax_exempt: v.tax_exempt === true ? 1 : 0, variants: options2(v.variants), modifiers: options2(v.modifiers),
  });
  if (Array.isArray(v.recipe)) {
    await s.store.saveRecipe(row.id, lines(v.recipe).filter((l) => str(l.ingredient_id) && num(l.qty) > 0).map((l) => ({ ingredient_id: str(l.ingredient_id), qty: num(l.qty) })));
  }
  return row;
}

async function dishOf(s: S, id: unknown) {
  const m = (await s.store.listMenuItems({ includeUnavailable: true })).find((k) => k.id === id);
  if (!m) throw new HttpError(404, "Dish not found.");
  return m;
}

const menu: Page<S> = {
  menu: "/restaurant/menu",
  async view(s, p) {
    const categories = await s.store.listCategories(true);
    const rows = await s.store.listMenuItems({ categoryId: p.category || null, search: p.q, includeUnavailable: true });
    const manage = s.can("rest.menu");
    return {
      title: "Categories & Dishes",
      search: "Dish name or code",
      filters: [{ key: "category", label: "Category", type: "choice", value: p.category ?? "", options: options(categories, "All dishes") }],
      actions: [
        ...(manage ? [{ label: "Add dish", icon: "add" as const, op: "add", fields: await dishFields(s, null, p.category ?? "") }] : []),
        { label: `Categories (${categories.length})`, icon: "box", open: { page: "/restaurant/menu/categories" } },
      ],
      sections: [{
        note: more(rows),
        empty: "No dishes.",
        rows: shown(rows).map((m) => ({
          title: m.name,
          detail: join(m.code, (m as { category_name?: string | null }).category_name, m.takeaway_price ? `takeaway ${rs(m.takeaway_price)}` : null, m.station),
          amount: rs(m.price),
          pill: activePill(m.is_available, "Unavailable"),
          open: manage ? { page: "/restaurant/menu/dish", params: { id: m.id } } : undefined,
        })),
      }],
    };
  },
  ops: {
    add: { once: "rest_menu_items", async run(s, _a, v) { await saveDish(s, null, v); return { message: "Dish added." }; } },
  },
};

const dish: Page<S> = {
  menu: "/restaurant/menu",
  async view(s, p) {
    const m = await dishOf(s, p.id);
    const variants = (m.variants as unknown as PriceOption[]) ?? [];
    const modifiers = (m.modifiers as unknown as PriceOption[]) ?? [];
    const recipe = await s.store.getRecipe(m.id);
    const cost = recipe.reduce((sum, r) => sum + r.qty * r.cost, 0);
    const sections: Section[] = [{
      title: join(m.code, !m.is_available && "unavailable"),
      figures: [
        { label: "Price (dine-in)", value: rs(m.price), strong: true },
        { label: "Takeaway / delivery", value: m.takeaway_price ? rs(m.takeaway_price) : "Same" },
        { label: "Station", value: m.station ?? "Kitchen" },
        ...(recipe.length ? [{ label: "Food cost", value: rs(cost) }, { label: "Margin", value: m.price ? `${rs(m.price - cost)} (${Math.round(((m.price - cost) / m.price) * 100)} %)` : rs(m.price - cost) }] : []),
      ],
      actions: s.can("rest.menu")
        ? [
            { label: "Edit", icon: "edit", op: "edit", args: { id: m.id }, fields: await dishFields(s, m) },
            { label: m.is_available ? "Mark unavailable" : "Mark available", op: "available", args: { id: m.id } },
            { label: "Delete", icon: "delete", danger: true, op: "delete", args: { id: m.id }, confirm: `Delete the dish "${m.name}"? Past invoices keep its name and price.` },
          ]
        : [],
    }];
    if (variants.length) sections.push({ title: "Sizes", rows: variants.map((o) => ({ title: o.name, amount: rs(o.price) })) });
    if (modifiers.length) sections.push({ title: "Add-ons", rows: modifiers.map((o) => ({ title: o.name, amount: `+ ${rs(o.price)}` })) });
    if (recipe.length) sections.push({ title: "Recipe", rows: recipe.map((r) => ({ title: r.name, amount: `${r.qty} ${r.unit}` })) });
    return { title: m.name, sections };
  },
  ops: {
    edit: { async run(s, a, v) { await saveDish(s, await dishOf(s, a.id), v); } },
    available: {
      async run(s, a) {
        const m = await dishOf(s, a.id);
        await s.store.saveMenuItem({ ...m, is_available: m.is_available ? 0 : 1 });
      },
    },
    delete: { async run(s, a) { await s.store.deleteMenuItem(str(a.id)); return { message: "Dish deleted.", back: true }; } },
  },
};

// ── Deals and offers ──

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
interface Schedule { start_date?: string | null; end_date?: string | null; days?: string | null; start_time?: string | null; end_time?: string | null }

function scheduleText(x: Schedule) {
  return join(
    (x.start_date || x.end_date) && `${x.start_date ? dmy(x.start_date) : "any day"} to ${x.end_date ? dmy(x.end_date) : "any day"}`,
    x.days && x.days.split(",").map((d) => DAYS[Number(d)]).join(" "),
    x.start_time && x.end_time && `${x.start_time} to ${x.end_time}`,
  ) || "Always";
}
const scheduleFields = (x: Schedule | null): Field[] => [
  { key: "start_date", label: "From date (empty: always)", type: "date", value: x?.start_date ?? "" },
  { key: "end_date", label: "To date", type: "date", value: x?.end_date ?? "" },
  { key: "start_time", label: "From time", type: "time", value: x?.start_time ?? "" },
  { key: "end_time", label: "To time", type: "time", value: x?.end_time ?? "" },
  { key: "days", label: "Days (none: every day)", type: "multi", value: (x?.days ?? "").split(",").filter(Boolean), options: DAYS.map((d, i) => ({ value: String(i), label: d })) },
];
const scheduleInput = (v: Values) => ({
  start_date: strOrNull(v.start_date), end_date: strOrNull(v.end_date), start_time: strOrNull(v.start_time), end_time: strOrNull(v.end_time),
  days: lines(v.days).map(String).sort().join(",") || null,
});

type Deal = Awaited<ReturnType<RestaurantStore["listDeals"]>>[number];

async function dealFields(s: S, d: Deal | null): Promise<Field[]> {
  const dishes = await s.store.listMenuItems({ includeUnavailable: true });
  // A dish and its size are one choice, as "id|size".
  const choices = dishes.flatMap((m) => [
    { value: `${m.id}|`, label: m.name },
    ...((m.variants as unknown as PriceOption[]) ?? []).map((v) => ({ value: `${m.id}|${v.name}`, label: `${m.name} (${v.name})` })),
  ]);
  return [
    { key: "code", label: "Code", type: "text", value: d?.code ?? "", required: true },
    { key: "name", label: "Deal name", type: "text", value: d?.name ?? "", required: true },
    { key: "price", label: "Deal price", type: "number", value: d?.price ?? "", required: true },
    {
      key: "items", label: "Dishes in the deal", type: "rows",
      value: (d?.items ?? []).map((c) => ({ dish: `${c.menu_item_id}|${c.variant ?? ""}`, qty: c.qty })),
      columns: [{ key: "dish", label: "Dish", type: "choice", options: choices }, { key: "qty", label: "Quantity", type: "number", value: 1 }],
    },
    { key: "description", label: "Description", type: "text", value: d?.description ?? "" },
    { key: "max_redemptions", label: "Maximum sales (optional)", type: "number", value: d?.max_redemptions ?? "" },
    ...scheduleFields(d),
    { key: "is_active", label: "Active", type: "switch", value: d ? d.is_active !== 0 : true },
  ];
}

const dealInput = (v: Values) => ({
  code: str(v.code), name: str(v.name), price: str(v.price) === "" ? NaN : Number(v.price), description: strOrNull(v.description),
  max_redemptions: num(v.max_redemptions) || null, is_active: flag(v.is_active), ...scheduleInput(v),
  items: lines(v.items).filter((l) => str(l.dish)).map((l): DealComponent => {
    const [menu_item_id, variant] = str(l.dish).split("|");
    return { menu_item_id, variant: variant || null, qty: num(l.qty) || 1 };
  }),
});

const deals: Page<S> = {
  menu: "/restaurant/deals",
  async view(s) {
    const rows = await s.store.listDeals(true);
    const dishes = new Map((await s.store.listMenuItems({ includeUnavailable: true })).map((m) => [m.id, m.name]));
    const manage = s.can("rest.menu");
    return {
      title: "Deals & Combos",
      actions: manage ? [{ label: "Add deal", icon: "add", op: "add", fields: await dealFields(s, null) }] : [],
      sections: [{
        empty: "No deals yet.",
        rows: await Promise.all(rows.map(async (d) => ({
          title: d.name,
          detail: join(
            d.items.map((c) => `${c.qty} x ${dishes.get(c.menu_item_id) ?? "?"}${c.variant ? ` (${c.variant})` : ""}`).join(", "),
            scheduleText(d),
            d.max_redemptions ? `${d.redemptions}/${d.max_redemptions} used` : `${d.redemptions} sold`,
          ),
          amount: rs(d.price),
          pill: activePill(d.is_active),
          actions: manage
            ? [
                { label: "Edit", icon: "edit" as const, op: "edit", args: { id: d.id }, fields: await dealFields(s, d) },
                { label: "Delete", icon: "delete" as const, danger: true, op: "delete", args: { id: d.id }, confirm: `Delete the deal "${d.name}"?` },
              ]
            : [],
        }))),
      }],
    };
  },
  ops: {
    add: { once: "rest_deals", async run(s, _a, v) { await s.store.saveDeal(dealInput(v)); } },
    edit: {
      async run(s, a, v) {
        const d = (await s.store.listDeals(true)).find((k) => k.id === a.id);
        if (!d) throw new HttpError(404, "Deal not found.");
        await s.store.saveDeal({ ...d, ...dealInput(v), id: d.id });
      },
    },
    delete: { async run(s, a) { await s.store.deleteDeal(str(a.id)); return { message: "Deal deleted." }; } },
  },
};

type Offer = Awaited<ReturnType<RestaurantStore["listOffers"]>>[number];
const OFFER_TYPES = { percent: "% off", fixed: "Rs off", bogo: "Buy 1 get 1", buy_x_get_y: "Buy X get Y" };
const benefit = (o: Offer) =>
  o.type === "percent" ? `${o.value}% off` : o.type === "fixed" ? `Rs ${o.value} off` : o.type === "bogo" ? "Buy 1 get 1 free" : `Buy ${o.buy_qty} get ${o.get_qty} free`;

async function offerFields(s: S, o: Offer | null): Promise<Field[]> {
  const categories = await s.store.listCategories(true);
  const dishes = await s.store.listMenuItems({ includeUnavailable: true });
  const n = (key: string, label: string, value: unknown, help?: string): Field => ({ key, label, type: "number", value: value ?? "", help });
  const chosen = (kind: string) => (o?.applies_to === kind ? o.target_ids : []);
  return [
    { key: "code", label: "Code", type: "text", value: o?.code ?? "", required: true },
    { key: "name", label: "Offer name", type: "text", value: o?.name ?? "", required: true },
    { key: "type", label: "Type", type: "choice", value: o?.type ?? "percent", options: pick(OFFER_TYPES) },
    n("value", "Percent or rupees off", o?.value || "", "For % off and Rs off."),
    n("buy_qty", "Buy", o?.buy_qty, "For Buy X get Y."),
    n("get_qty", "Get free", o?.get_qty, "The cheapest qualifying items are the free ones."),
    { key: "applies_to", label: "Applies to", type: "choice", value: o?.applies_to ?? "order", options: pick({ order: "Whole bill", category: "Selected categories", items: "Selected dishes" }) },
    { key: "categories", label: "Categories (if selected categories)", type: "multi", value: chosen("category"), options: options(categories) },
    { key: "dishes", label: "Dishes (if selected dishes)", type: "multi", value: chosen("items"), options: options(dishes) },
    n("min_order", "Minimum bill (Rs)", o?.min_order),
    n("min_qty", "Minimum items", o?.min_qty),
    n("max_discount", "Maximum discount (Rs)", o?.max_discount),
    { key: "coupon_code", label: "Coupon code (optional)", type: "text", value: o?.coupon_code ?? "" },
    n("usage_limit", "Usage limit (total)", o?.usage_limit),
    ...scheduleFields(o),
    { key: "is_active", label: "Active", type: "switch", value: o ? o.is_active !== 0 : true },
    { key: "stackable", label: "Can combine with other stackable offers", type: "switch", value: !!o?.stackable },
    { key: "exclude_discounted", label: "Skip deal items", type: "switch", value: o ? o.exclude_discounted !== 0 : true },
  ];
}

const offerInput = (v: Values) => {
  const applies = v.applies_to === "category" ? "category" : v.applies_to === "items" ? "items" : "order";
  return {
    code: str(v.code), name: str(v.name), type: str(v.type) as Offer["type"], value: num(v.value), buy_qty: numOrNull(v.buy_qty), get_qty: numOrNull(v.get_qty),
    applies_to: applies as Offer["applies_to"], target_ids: applies === "order" ? [] : lines(applies === "category" ? v.categories : v.dishes).map(String),
    min_order: numOrNull(v.min_order), min_qty: numOrNull(v.min_qty), max_discount: numOrNull(v.max_discount), coupon_code: strOrNull(v.coupon_code), usage_limit: numOrNull(v.usage_limit),
    is_active: flag(v.is_active), stackable: v.stackable === true ? 1 : 0, exclude_discounted: flag(v.exclude_discounted), ...scheduleInput(v),
  };
};

const offers: Page<S> = {
  menu: "/restaurant/offers",
  async view(s) {
    const rows = await s.store.listOffers();
    const manage = s.can("rest.menu");
    return {
      title: "Offers & Promotions",
      actions: manage ? [{ label: "Add offer", icon: "add", op: "add", fields: await offerFields(s, null) }] : [],
      sections: [{
        note: "Each offer applies once per bill. A non-stackable offer is never combined with another.",
        empty: "No offers yet.",
        rows: await Promise.all(rows.map(async (o) => ({
          title: o.name,
          detail: join(
            o.code,
            o.applies_to === "order" ? "whole bill" : `${o.target_ids.length} ${o.applies_to === "category" ? "categories" : "dishes"}`,
            o.min_order && `min Rs ${o.min_order}`,
            o.coupon_code && `coupon ${o.coupon_code}`,
            scheduleText(o),
            o.usage_limit ? `${o.used_count}/${o.usage_limit} used` : `${o.used_count} used`,
          ),
          amount: benefit(o),
          pill: activePill(o.is_active),
          actions: manage
            ? [
                { label: "Edit", icon: "edit" as const, op: "edit", args: { id: o.id }, fields: await offerFields(s, o) },
                { label: "Delete", icon: "delete" as const, danger: true, op: "delete", args: { id: o.id }, confirm: `Delete the offer "${o.name}"? Past bills keep their discount.` },
              ]
            : [],
        }))),
      }],
    };
  },
  ops: {
    add: { once: "rest_offers", async run(s, _a, v) { await s.store.saveOffer(offerInput(v)); } },
    edit: {
      async run(s, a, v) {
        const o = (await s.store.listOffers()).find((k) => k.id === a.id);
        if (!o) throw new HttpError(404, "Offer not found.");
        await s.store.saveOffer({ ...o, ...offerInput(v), id: o.id });
      },
    },
    delete: { async run(s, a) { await s.store.deleteOffer(str(a.id)); return { message: "Offer deleted." }; } },
  },
};

// ── Tables ──

type Table = Awaited<ReturnType<RestaurantStore["listTables"]>>[number];
const tableFields = (t: Table | null): Field[] => [
  { key: "name", label: "Table name / number", type: "text", value: t?.name ?? "", required: true },
  { key: "capacity", label: "Seats", type: "number", value: t?.capacity ?? 4 },
  { key: "area", label: "Area / floor", type: "text", value: t?.area ?? "" },
  { key: "sort_order", label: "Display order", type: "number", value: t?.sort_order ?? 0 },
  { key: "is_active", label: "In use", type: "switch", value: t ? t.is_active !== 0 : true },
];
const tableInput = (v: Values) => ({ name: str(v.name), capacity: num(v.capacity), area: strOrNull(v.area), sort_order: num(v.sort_order), is_active: flag(v.is_active) });

const tables: Page<S> = {
  menu: "/restaurant/tables",
  async view(s) {
    const rows = await s.store.listTables(true);
    const manage = s.can("rest.menu");
    return {
      title: "Table Setup",
      actions: manage ? [{ label: "Add table", icon: "add", op: "add", fields: tableFields(null) }] : [],
      sections: [{
        empty: "No tables yet.",
        rows: rows.map((t) => {
          const actions: Action[] = [];
          if (manage) actions.push({ label: "Edit", icon: "edit", op: "edit", args: { id: t.id }, fields: tableFields(t) });
          if (!t.current_order_id) actions.push({ label: t.status === "reserved" ? "Unreserve" : "Reserve", op: "reserve", args: { id: t.id, on: t.status !== "reserved" } });
          if (manage) actions.push({ label: "Delete", icon: "delete", danger: true, op: "delete", args: { id: t.id }, confirm: `Delete table ${t.name}?` });
          return {
            title: t.name,
            detail: join(t.area, `${t.capacity} seats`),
            pill: !t.is_active ? { text: "Not in use", tone: "muted" as const } : t.current_order_id ? { text: `Order #${t.order_no}`, tone: "warn" as const } : t.status === "reserved" ? { text: "Reserved", tone: "info" as const } : { text: "Free", tone: "good" as const },
            actions,
          };
        }),
      }],
    };
  },
  ops: {
    add: { once: "rest_tables", async run(s, _a, v) { await s.store.saveTable(tableInput(v)); } },
    edit: {
      async run(s, a, v) {
        const t = (await s.store.listTables(true)).find((k) => k.id === a.id);
        if (!t) throw new HttpError(404, "Table not found.");
        await s.store.saveTable({ ...t, ...tableInput(v) });
      },
    },
    reserve: { async run(s, a) { await s.store.setTableReserved(str(a.id), a.on === true); } },
    delete: { async run(s, a) { await s.store.deleteTable(str(a.id)); return { message: "Table deleted." }; } },
  },
};

// ── Ingredients ──

type Ingredient = Awaited<ReturnType<RestaurantStore["listIngredients"]>>[number];
const qty = (n: number) => Math.round(n * 1000) / 1000;
const low = (i: Ingredient) => i.reorder_level > 0 && i.stock <= i.reorder_level;

const ingredientFields = (i: Ingredient | null): Field[] => [
  { key: "name", label: "Name", type: "text", value: i?.name ?? "", required: true },
  { key: "unit", label: "Recipe unit (g, ml, pcs)", type: "text", value: i?.unit ?? "", required: true },
  { key: "cost", label: "Cost per recipe unit", type: "number", value: i?.cost ?? "" },
  { key: "purchase_unit", label: "Purchase unit (kg, crate)", type: "text", value: i?.purchase_unit ?? "" },
  { key: "purchase_factor", label: "Recipe units per purchase unit", type: "number", value: i?.purchase_factor ?? 1 },
  { key: "reorder_level", label: "Reorder level (recipe units)", type: "number", value: i?.reorder_level || "" },
];
const ingredientInput = (v: Values) => ({
  name: str(v.name), unit: str(v.unit), cost: num(v.cost), purchase_unit: strOrNull(v.purchase_unit), purchase_factor: num(v.purchase_factor), reorder_level: num(v.reorder_level),
});

async function ingredientOf(s: S, id: unknown) {
  const i = (await s.store.listIngredients()).find((k) => k.id === id);
  if (!i) throw new HttpError(404, "Ingredient not found.");
  return i;
}

const inventory: Page<S> = {
  menu: "/restaurant/inventory",
  async view(s, p) {
    const q = (p.q ?? "").toUpperCase();
    const all = await s.store.listIngredients();
    const rows = all.filter((i) => !q || i.name.toUpperCase().includes(q));
    const from = p.from ?? daysAgo(6);
    const to = p.to ?? s.today;
    const usage = await s.store.ingredientUsage(from, to);
    const lowOnes = all.filter(low).length;
    return {
      title: "Ingredients",
      search: "Ingredient",
      filters: [{ key: "from", label: "Usage from", type: "date", value: from }, { key: "to", label: "To", type: "date", value: to }],
      actions: s.can("rest.menu") ? [{ label: "Add ingredient", icon: "add", op: "add", fields: ingredientFields(null) }] : [],
      sections: [
        { figures: [{ label: "Stock value", value: rs(all.reduce((sum, i) => sum + Math.max(0, i.stock) * i.cost, 0)), strong: true }, { label: "Low stock", value: String(lowOnes) }] },
        {
          title: "Stock",
          note: more(rows),
          empty: "No ingredients. Give dishes a recipe and stock goes down when they go to the kitchen.",
          rows: shown(rows).map((i) => ({
            title: i.name,
            detail: join(`${rs(i.cost)} / ${i.unit}`, i.reorder_level ? `reorder at ${i.reorder_level}` : null),
            amount: `${qty(i.stock)} ${i.unit}`,
            pill: low(i) ? { text: "Low", tone: "bad" as const } : undefined,
            open: { page: "/restaurant/inventory/view", params: { id: i.id } },
          })),
        },
        {
          title: "Usage and wastage",
          empty: "No stock movement in this period.",
          rows: usage.map((u) => ({ title: u.name, detail: join(`wasted ${u.wasted} ${u.unit}`, `purchased ${u.purchased} ${u.unit}`), amount: `${u.used} ${u.unit} used` })),
        },
      ],
    };
  },
  ops: {
    add: { once: "rest_ingredients", async run(s, _a, v) { await s.store.saveIngredient(ingredientInput(v)); } },
  },
};

const ingredient: Page<S> = {
  menu: "/restaurant/inventory",
  async view(s, p) {
    const i = await ingredientOf(s, p.id);
    const history = await s.store.ingredientLedger(i.id);
    const moves = [...history.moves].sort((a, b) => (b.date + b.at).localeCompare(a.date + a.at));
    const actions: Action[] = s.can("rest.menu")
      ? [
          {
            label: "Stock in / out", icon: "box", op: "stock", args: { id: i.id },
            fields: [
              { key: "kind", label: "Type", type: "choice", value: "purchase", options: pick({ purchase: "Purchase / stock in", wastage: "Wastage / spoilage", adjustment: "Adjustment (+ or -)", count: "Stock count (set exact amount)" }) },
              { key: "qty", label: "Quantity", type: "number", required: true },
              ...(i.purchase_unit
                ? [{ key: "in", label: "Quantity is in", type: "choice" as const, value: "purchase", options: [{ value: "purchase", label: `${i.purchase_unit} (1 = ${i.purchase_factor} ${i.unit})` }, { value: "recipe", label: i.unit }] }]
                : []),
              { key: "note", label: "Supplier / reason", type: "text" },
            ],
          },
          { label: "Edit", icon: "edit", op: "edit", args: { id: i.id }, fields: ingredientFields(i) },
        ]
      : [];
    return {
      title: i.name,
      sections: [
        { figures: [{ label: "In stock", value: `${qty(i.stock)} ${i.unit}`, strong: true }, { label: "Cost per unit", value: rs(i.cost) }], actions },
        {
          title: "History", note: more(moves), empty: "No movements.",
          rows: shown(moves).map((m) => ({ title: m.label, detail: join(dmy(m.date), m.ref, m.party, ...(m.details ?? [])), amount: `${m.qty > 0 ? "+" : ""}${qty(m.qty)}` })),
        },
      ],
    };
  },
  ops: {
    edit: { async run(s, a, v) { await s.store.saveIngredient({ ...(await ingredientOf(s, a.id)), ...ingredientInput(v) }); } },
    stock: {
      once: "rest_stock_moves",
      async run(s, a, v) {
        const i = await ingredientOf(s, a.id);
        const kind = (["purchase", "wastage", "adjustment", "count"] as const).find((k) => k === v.kind) ?? "purchase";
        const factor = v.in === "purchase" && i.purchase_unit ? i.purchase_factor : 1;
        await s.store.adjustStock(i.id, kind, str(v.qty) === "" ? NaN : Number(v.qty) * factor, str(v.note));
        return { message: "Stock saved." };
      },
    },
  },
};

// ── Reports and audit ──

const DIMS = { day: "Daily sales", hour: "Sales by hour", category: "Sales by category", dish: "Sales by dish", table: "Sales by table", cashier: "Sales by cashier", deal: "Deal performance", offer: "Offers and discounts" };
const METHOD: Record<string, string> = { cash: "Cash", card: "Card", bank: "Bank", digital: "Digital wallet" };

const reports: Page<S> = {
  menu: "/restaurant/reports",
  async view(s, p) {
    const dim = (p.dim && p.dim in DIMS ? p.dim : "day") as keyof typeof DIMS;
    const from = p.from ?? daysAgo(6);
    const to = p.to ?? s.today;
    const sum = await s.store.salesSummary(from, to);
    const pays = await s.store.paymentBreakdown(from, to);
    const rows = await s.store.salesBy(dim, from, to);
    const counts = (await s.store.praSubmissions()).reduce<Record<string, number>>((m, x) => ({ ...m, [x.status]: (m[x.status] ?? 0) + 1 }), {});
    const figure = (label: string, value: number, strong = false) => ({ label, value: rs(value), strong });
    return {
      title: "Restaurant Reports",
      filters: [
        { key: "dim", label: "Report", type: "choice", value: dim, options: pick(DIMS) },
        { key: "from", label: "From", type: "date", value: from },
        { key: "to", label: "To", type: "date", value: to },
      ],
      sections: [
        {
          figures: [
            figure("Net sales", sum.netSales, true), figure("Collected", sum.collected, true), figure("Gross sales", sum.grossSales), figure("Discounts", sum.discounts),
            { label: "Refunds", value: `${rs(sum.refunds)} (${sum.refundCount})` }, figure("Sales tax", sum.taxCollected), figure("Service charge", sum.serviceCharges),
            { label: "Bills", value: String(sum.orders) }, figure("Average bill", sum.averageOrder), { label: "Cancelled orders", value: String(sum.cancelled) },
          ],
        },
        {
          title: DIMS[dim],
          note: more(rows),
          empty: "No sales in this period.",
          rows: shown(rows).map((r) => ({
            title: dim === "hour" ? `${r.label}:00` : String(r.label),
            detail: `${dim === "offer" ? "Times used" : dim === "category" || dim === "dish" ? "Quantity" : dim === "deal" ? "Sold" : "Bills"} ${Math.round(Number(r.qty) * 100) / 100}`,
            amount: rs((r as { amount?: number }).amount),
          })),
        },
        { title: "Payment methods", figures: Object.entries(pays).map(([k, v]) => ({ label: METHOD[k] ?? k, value: rs(v) })) },
        ...(Object.keys(counts).length ? [{ title: "PRA submissions (all time)", figures: Object.entries(counts).map(([k, v]) => ({ label: k.replace(/_/g, " "), value: String(v) })) }] : []),
      ],
    };
  },
};

const audit: Page<S> = {
  menu: "/restaurant/audit",
  async view(s, p) {
    const q = (p.q ?? "").toLowerCase();
    const rows = (await s.store.audits(1000)).filter((r) => !q || `${r.action} ${r.user_name} ${r.detail}`.toLowerCase().includes(q));
    return {
      title: "Audit Log",
      search: "refund, price, pra, a name",
      sections: [{
        note: more(rows),
        empty: "Nothing recorded.",
        rows: shown(rows).map((r) => ({ title: r.action, detail: join(when(r.created_at), r.user_name, r.record_type, r.detail && r.detail.length > 140 ? `${r.detail.slice(0, 140)}...` : r.detail) })),
      }],
    };
  },
};

// ── Billing and tax ──

const settingFields = (v: Record<string, string>): Field[] => [
  { key: REST_SETTINGS.cashRate, label: "Tax % when paid in cash", type: "number", value: v[REST_SETTINGS.cashRate], required: true, help: "0 if your restaurant is not charged sales tax." },
  { key: REST_SETTINGS.cardRate, label: "Tax % by card / bank / wallet", type: "number", value: v[REST_SETTINGS.cardRate] },
  { key: REST_SETTINGS.serviceChargePct, label: "Service charge % (dine-in)", type: "number", value: v[REST_SETTINGS.serviceChargePct] },
  { key: REST_SETTINGS.serviceChargeTaxable, label: "Tax the service charge", type: "switch", value: v[REST_SETTINGS.serviceChargeTaxable] !== "false" },
  { key: REST_SETTINGS.stations, label: "Kitchen stations (comma separated)", type: "text", value: v[REST_SETTINGS.stations] },
  { key: REST_SETTINGS.dailyTarget, label: "Daily sales target (Rs)", type: "number", value: v[REST_SETTINGS.dailyTarget] },
];

async function readSettings(s: S) {
  const keys = [REST_SETTINGS.cashRate, REST_SETTINGS.cardRate, REST_SETTINGS.serviceChargePct, REST_SETTINGS.serviceChargeTaxable, REST_SETTINGS.stations, REST_SETTINGS.dailyTarget];
  const out: Record<string, string> = {};
  for (const k of keys) out[k] = (await s.store.settings.get(k)) ?? "";
  return out;
}

const settings: Page<S> = {
  menu: "/restaurant/settings",
  async view(s) {
    const v = await readSettings(s);
    const fields = settingFields(v);
    const edit = s.can("rest.settings");
    return {
      title: "Billing & Tax",
      sections: [{
        note: edit
          ? "No tax rate is assumed: enter the rates that apply to you from the current PRA notifications."
          : "You can view these settings; changing them needs the \"Tax and PRA settings\" permission.",
        figures: fields.map((f) => ({ label: f.label, value: f.type === "switch" ? (f.value ? "Yes" : "No") : str(f.value) || "Not set" })),
        actions: edit ? [{ label: "Change", icon: "edit", op: "save", fields }] : [],
      }],
    };
  },
  ops: {
    save: {
      async run(s, _a, v) {
        if (str(v[REST_SETTINGS.cashRate]) === "") throw new HttpError(400, "Enter the cash tax rate (0 if your restaurant is not charged sales tax).");
        const before = await readSettings(s);
        for (const f of settingFields(before)) {
          if (!(f.key in v)) continue;
          const next = f.type === "switch" ? String(v[f.key] === true) : str(v[f.key]);
          if (next !== before[f.key]) await s.store.settings.set(f.key, next);
        }
      },
    },
  },
};

// ── PRA ──

const PRA_LABEL: Record<string, string> = {
  sending: "Sending", queued: "Queued", accepted: "Accepted", rejected: "Rejected by PRA", needs_reconciliation: "Needs reconciliation",
  blocked: "Blocked", legacy: "Sent by desktop", pending: "Pending", retry_pending: "Will retry", manual_review: "Check on PRA", submitting: "Sending",
};
const STATE: Record<string, string> = {
  disabled: "Disabled", setup_required: "Setup required", sandbox_ready: "Sandbox ready", awaiting_whitelist: "Awaiting whitelist",
  ready_for_approval: "Ready for approval", live: "Live", suspended: "Suspended",
};
const tone = (st: string) => (st === "accepted" ? "good" : st === "rejected" ? "bad" : ["needs_reconciliation", "blocked", "manual_review"].includes(st) ? "warn" : "info") as "good" | "bad" | "warn" | "info";
const fiscalField: Field[] = [{ key: "fiscalNo", label: "PRA fiscal invoice number", type: "text", required: true, help: "Exactly as PRA's IMS Fiscal Report shows it." }];

const praPage: Page<S> = {
  menu: "/restaurant/pra",
  async view(s, p) {
    const status = await pra.status(s.env.sql, s.env.caller, s.env.branch);
    const filter = p.status ?? "";
    const filters: Field[] = [{
      key: "status", label: "Show", type: "choice", value: filter,
      options: [{ value: "", label: "All" }, ...(status.managed ? ["needs_reconciliation", "blocked", "rejected", "queued", "accepted"] : ["pending", "retry_pending", "manual_review", "rejected", "accepted"]).map((k) => ({ value: k, label: PRA_LABEL[k] }))],
    }];
    if (status.managed) {
      const rows = await pra.list(s.env.sql, s.env.caller, { status: filter || undefined }, s.env.branch);
      const owner = s.env.caller.role === "owner";
      return {
        title: "PRA e-Invoicing",
        filters,
        sections: [
          {
            note: "Your bills are sent to PRA by MAVIN's server. A receipt shows the PRA number only once PRA has accepted the bill.",
            figures: [{ label: "State", value: STATE[status.state] ?? status.state, strong: true }],
            actions: [{ label: "Send pending now", icon: "send", op: "process" }],
          },
          {
            title: "Submissions",
            empty: "No PRA submissions.",
            rows: rows.map((r) => {
              const x = r as unknown as { id: string; usin: string; refUsin: string | null; invoiceType: number; status: string; total: number; fiscalInvoiceNo: string | null; blockedReason: string | null; responseText: string | null; createdAt: string };
              return {
                title: `Invoice ${x.usin}${x.invoiceType === 3 ? ` (credit of ${x.refUsin})` : ""}`,
                detail: join(when(x.createdAt), x.fiscalInvoiceNo, x.blockedReason ?? (x.status === "accepted" ? null : x.responseText)),
                amount: rs(x.total),
                pill: { text: PRA_LABEL[x.status] ?? x.status, tone: tone(x.status) },
                actions: [
                  ...(owner && (x.status === "needs_reconciliation" || x.status === "legacy") ? [{ label: "Found on PRA", icon: "check" as const, op: "found", args: { id: x.id }, fields: fiscalField }] : []),
                  ...(owner && (x.status === "needs_reconciliation" || x.status === "rejected")
                    ? [{ label: x.status === "rejected" ? "Send again" : "Not on PRA", op: "resend", args: { id: x.id }, confirm: `Send invoice ${x.usin} again?` }]
                    : []),
                ],
              };
            }),
          },
        ],
      };
    }
    const rows = await s.store.praSubmissions(filter || undefined);
    return {
      title: "PRA e-Invoicing",
      filters,
      sections: [{
        note: "PRA is connected on the computer that bills (PRA's fiscal device or token). Set it up and send from there; here you see the result of each bill.",
        empty: "No PRA submissions.",
        rows: shown(rows).map((x) => ({
          title: `Invoice ${x.usin}${x.invoice_type === 3 ? ` (credit of ${x.ref_usin})` : ""}`,
          detail: join(x.pra_invoice_no, x.status === "accepted" ? null : x.last_error ?? x.response_text),
          amount: rs(x.total),
          pill: { text: PRA_LABEL[x.status] ?? x.status, tone: tone(x.status) },
          actions: s.can("rest.settings") && ["manual_review", "rejected", "retry_pending"].includes(x.status)
            ? [{ label: "Found on PRA", icon: "check" as const, op: "accepted", args: { id: x.id }, fields: fiscalField }]
            : [],
        })),
      }],
    };
  },
  ops: {
    process: { direct: true, async run(s) { await pra.sweep(s.env.sql, {}, s.env.caller.tenantId!); return { message: "Pending bills checked and sent." }; } },
    found: { direct: true, async run(s, a, v) { await pra.reconcile(s.env.sql, s.env.caller, { id: a.id, found: true, fiscalNo: str(v.fiscalNo) }); return { message: "Recorded as accepted." }; } },
    resend: { direct: true, async run(s, a) { await pra.reconcile(s.env.sql, s.env.caller, { id: a.id, found: false }); return { message: "Queued to send again." }; } },
    accepted: { async run(s, a, v) { await s.store.resolvePra(str(a.id), "accepted", str(v.fiscalNo)); return { message: "Recorded as accepted." }; } },
  },
};

export const restModule: Module<S> = {
  type: "restaurant",
  async open(env, x, newId) {
    const ctx = await contextOf(env);
    return { store: storeOver(env, x, ctx, newId), env, can: (a) => !ctx.deniedActions.includes(a), today: dayOf(new Date()) };
  },
  refusal(e) {
    if (!(e instanceof RestError)) return null;
    const status = { UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, INVALID: 400, CONFLICT: 409 }[e.code];
    return new HttpError(status, e.message);
  },
  pages: {
    "/restaurant/menu": menu,
    "/restaurant/menu/categories": menuCategories,
    "/restaurant/menu/dish": dish,
    "/restaurant/deals": deals,
    "/restaurant/offers": offers,
    "/restaurant/tables": tables,
    "/restaurant/inventory": inventory,
    "/restaurant/inventory/view": ingredient,
    "/restaurant/reports": reports,
    "/restaurant/audit": audit,
    "/restaurant/settings": settings,
    "/restaurant/pra": praPage,
  },
};
