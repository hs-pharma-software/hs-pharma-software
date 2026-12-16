"use client";

import React, { useEffect, useState } from "react";
import { invoiceLabel } from "@/lib/invoiceLabel";
import Link from "next/link";
import { motion } from "motion/react";
import { dbSelect } from "@/lib/db";
import { isTauri, useIsTauri } from "@/lib/platform";
import { useAuthStore } from "@/store/authStore";
import { CountUp } from "@/components/ui/CountUp";
import {
  getLowStockProducts,
  getExpiringSoonBatches,
  getRecentInvoices,
  getTopSellingProducts,
  getTodaySummary,
  getInventoryByUnitType,
  getInventoryByCategory,
  countProducts,
  getYearTaxTotals,
  type LowStockRow,
  type ExpiringBatchRow,
  type RecentInvoiceRow,
  type TopProductRow,
  type TodaySummary,
  type InventoryUnitRow,
  type InventoryCategoryRow,
} from "@/lib/repo/dashboard";
import { getTotalPartyBalance } from "@/lib/repo/ledger";
import { loadLogo } from "@/lib/printTemplates";
import { maySeePurchases } from "@/lib/purchaseAccess";
import { businessType } from "@/config/businessTypes";
import { visibleNavFor } from "@/config/navFilter";
import { RestaurantDashboard } from "@/components/restaurant/RestaurantDashboard";
import { ElectricDashboard } from "@/components/electric/ElectricDashboard";
import { ELECTRIC_TYPE } from "@/lib/electric";
import { DistDashboard } from "@/components/dist/DistDashboard";
import { useFormTabs, canOpenKind } from "@/store/formTabsStore";
import { usePraContractor } from "@/lib/praClient";
import { FileText, ShoppingCart } from "lucide-react";
import { PharmacyDayPopup } from "@/components/dashboard/PharmacyDayPopup";
import { hasSharedCatalogAccess, isPharmacyFamilyType } from "@/lib/catalogAccess";
import { CatalogPricePopup } from "@/components/dashboard/CatalogPricePopup";
import { BreakdownWheel, TrendBars } from "@/components/ui/charts";
import { getSalesTrend, getTodaySalesSplit, type DayValue } from "@/lib/repo/dashboardCharts";

interface DashboardStats {
  customers: number;
  suppliers: number;
  products: number;
  customerReceivable: number;
  /** Null for a login without access to purchases (it is worked out from them). */
  supplierPayable: number | null;
}

const EMPTY_STATS: DashboardStats = { customers: 0, suppliers: 0, products: 0, customerReceivable: 0, supplierPayable: 0 };
const EMPTY_TODAY: TodaySummary = { sales: 0, invoiceCount: 0, expenses: 0, cashIn: 0, cashOut: 0 };

async function count(table: string, tenantScoped = false): Promise<number> {
  const tenantId = useAuthStore.getState().currentTenant?.id ?? null;
  const rows = await dbSelect<{ n: number }>(
    `SELECT COUNT(*) as n FROM ${table} WHERE deleted_at IS NULL ${tenantScoped ? "AND tenant_id = ?" : ""}`,
    tenantScoped ? [tenantId] : []
  );
  return rows[0]?.n ?? 0;
}

/* ── Donut chart ── */
const DONUT_COLORS = ["#3b82f6", "#10b981", "#8b5cf6", "#f97316", "#f43f5e", "#0ea5e9", "#f59e0b", "#14b8a6"];
/* ── Sales charts: the last 7 days and how today's sales were paid ── */
const rs = (n: number) => `Rs ${Math.round(n).toLocaleString()}`;
function SalesCharts({ tenantId }: { tenantId: string | null }) {
  const [trend, setTrend] = useState<DayValue[]>([]);
  const [split, setSplit] = useState({ collected: 0, credit: 0 });
  useEffect(() => {
    if (!isTauri() || !tenantId) return;
    void getSalesTrend(7).then(setTrend).catch((e) => console.error("Dashboard: sales trend failed", e));
    void getTodaySalesSplit().then(setSplit).catch((e) => console.error("Dashboard: sales split failed", e));
  }, [tenantId]);
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="lg:col-span-2">
        <Card title="Sales, last 7 days" href="/invoices">
          <TrendBars
            format={rs}
            points={trend.map((d) => ({ label: new Date(`${d.date}T00:00:00`).toLocaleDateString("en-PK", { weekday: "short", day: "numeric" }), value: d.value }))}
          />
        </Card>
      </div>
      <Card title="Today's sales: paid or credit">
        <BreakdownWheel
          centerLabel="Sales"
          format={rs}
          empty="No sales today"
          data={[{ label: "Collected", value: split.collected }, { label: "On credit", value: split.credit }]}
        />
      </Card>
    </div>
  );
}

/* ── KPI card ── */
function KpiCard({
  label, value, sub, money, accent, delay = 0,
}: {
  /** Null: this login may not see what the figure needs. */
  label: string; value: number | null; sub?: string; money?: boolean; accent?: string; delay?: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -2 }}
      transition={{ delay, type: "spring", stiffness: 260, damping: 28 }}
      className="flex flex-col gap-1 rounded-2xl bg-white p-5 shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04] transition-shadow duration-200 hover:shadow-[0_6px_18px_rgba(0,0,0,0.08)]"
    >
      <p className="text-[10px] font-semibold uppercase tracking-widest text-neutral-400">{label}</p>
      <p className="text-2xl font-bold tracking-tight text-neutral-900" style={accent ? { color: accent } : {}}>
        {value === null ? <span className="text-neutral-400">—</span> : <CountUp value={value} format={(n) => (money ? `Rs ${Math.round(n).toLocaleString()}` : String(Math.round(n)))} />}
      </p>
      {value === null ? <p className="text-xs text-neutral-500">Needs access to Purchase</p> : sub && <p className="text-xs text-neutral-400">{sub}</p>}
    </motion.div>
  );
}

/* ── Section card ── */
function Card({ title, badge, href, children }: { title: string; badge?: string | number; href?: string; children: React.ReactNode }) {
  return (
    <div className="rise-in flex flex-col rounded-2xl bg-white shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04]">
      <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-100">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold text-neutral-800">{title}</h3>
          {badge !== undefined && (
            <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-500">{badge}</span>
          )}
        </div>
        {href && (
          <Link href={href} className="-my-2 -mr-2 rounded-lg px-2 py-2 text-xs font-medium transition-colors hover:bg-neutral-50 hover:underline" style={{ color: "var(--accent)" }}>
            View all →
          </Link>
        )}
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

/* ── Days-until formatter ── */
function daysUntil(dateStr: string): number {
  const now = new Date();
  const exp = new Date(dateStr);
  return Math.ceil((exp.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

function ExpiryBadge({ dateStr }: { dateStr: string }) {
  const days = daysUntil(dateStr);
  if (days < 0) return <span className="rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-semibold text-red-700">Expired</span>;
  if (days <= 30) return <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">{days}d</span>;
  if (days <= 90) return <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-semibold text-orange-700">{days}d</span>;
  return <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">{days}d</span>;
}

/* ══════════════════════════════════════════════ Page ══════════════════════════════════════════════ */
/** Each business type gets its own dashboard; generic pharmacy/medical fallback for everything else. */
export default function DashboardPage() {
  const tenant = useAuthStore((s) => s.currentTenant);
  if (tenant && businessType(tenant.businessType).id === "restaurant") return <RestaurantDashboard name={tenant.name} />;
  if (tenant && businessType(tenant.businessType).id === ELECTRIC_TYPE) return <ElectricDashboard name={tenant.name} />;
  if (tenant && businessType(tenant.businessType).id === "distributor") return <DistDashboard name={tenant.name} />;
  if (tenant && ["general_store", "mobile_shop", "cloth_store"].includes(businessType(tenant.businessType).id)) return <GeneralStoreDashboard />;
  if (tenant && businessType(tenant.businessType).id === "lab") return <RedirectTo href="/lab" />;
  if (tenant && businessType(tenant.businessType).id === "banquet_hall") return <RedirectTo href="/banquet" />;
  if (tenant && businessType(tenant.businessType).id === "clinic") return <RedirectTo href="/clinic" />;
  if (tenant && ["hospital", "radiology_center"].includes(businessType(tenant.businessType).id)) return <HospitalLanding />;
  return <GeneralDashboard />;
}

function RedirectTo({ href }: { href: string }) {
  useEffect(() => {
    window.location.replace(href);
  }, [href]);
  return null;
}

/** A hospital login lands on the first page it may open (a receptionist on
 * Reception, a doctor on the Doctor Desk, the owner on the dashboard). */
function HospitalLanding() {
  const tenant = useAuthStore((s) => s.currentTenant);
  const perms = useAuthStore((s) => s.currentUser?.permissions ?? null);
  const first = tenant ? visibleNavFor(tenant.businessType, tenant.allowedModules, perms)[0] : undefined;
  const href = first ? (first.children?.[0]?.children?.[0]?.href ?? first.children?.[0]?.href ?? first.href) : "/hospital";
  return <RedirectTo href={href} />;
}

/* ── Category bar chart ── */
function CategoryChart({ data }: { data: InventoryCategoryRow[] }) {
  const max = Math.max(...data.map((r) => r.product_count), 1);
  if (data.length === 0) {
    return <div className="flex h-36 items-center justify-center text-xs text-neutral-400">No categories yet</div>;
  }
  return (
    <div className="space-y-2.5">
      {data.map((row, i) => (
        <div key={row.category}>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="truncate font-medium text-neutral-700 max-w-[140px]">{row.category}</span>
            <span className="ml-2 shrink-0 text-neutral-500">{row.product_count} items</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-100">
            <motion.div
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ delay: i * 0.04, duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="h-full origin-left rounded-full"
              style={{ width: `${(row.product_count / max) * 100}%`, background: DONUT_COLORS[i % DONUT_COLORS.length] }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

/* ── Quick action button ── */
function QuickAction({
  icon: Icon, label, sub, color, onClick,
}: {
  icon: React.ElementType; label: string; sub: string; color: string; onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex flex-1 items-center gap-3 rounded-2xl bg-white px-5 py-4 shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04] transition-all hover:shadow-md hover:ring-2 active:scale-[0.98]"
      style={{ "--qa-color": color } as React.CSSProperties}
    >
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-transform group-hover:scale-105"
        style={{ background: `${color}18`, color }}
      >
        <Icon size={22} />
      </div>
      <div className="text-left">
        <p className="text-sm font-semibold text-neutral-900">{label}</p>
        <p className="text-[11px] text-neutral-400">{sub}</p>
      </div>
      <span className="ml-auto text-lg font-light text-neutral-300 transition-colors group-hover:text-neutral-400">+</span>
    </button>
  );
}

/* ══════════════════════════════════════ General Store Dashboard ══════════════════════════════════════ */
function GeneralStoreDashboard() {
  const [stats, setStats] = useState<DashboardStats>(EMPTY_STATS);
  const [today, setToday] = useState<TodaySummary>(EMPTY_TODAY);
  const [lowStock, setLowStock] = useState<LowStockRow[]>([]);
  const [recentInvoices, setRecentInvoices] = useState<RecentInvoiceRow[]>([]);
  const [topProducts, setTopProducts] = useState<TopProductRow[]>([]);
  const [categories, setCategories] = useState<InventoryCategoryRow[]>([]);
  const tauriReady = useIsTauri();
  const { openNew } = useFormTabs();
  const sessionTenantGS = useAuthStore((s) => s.currentTenant);
  const tenantIdGS = sessionTenantGS?.id ?? null;

  useEffect(() => {
    if (!isTauri()) return;
    if (!tenantIdGS) return;
    (async () => {
      const [customers, suppliers, products, customerReceivable, supplierPayable, todaySummary, low, recent, top, cats] =
        await Promise.all([
          count("customers", true).catch(() => 0),
          count("suppliers", true).catch(() => 0),
          countProducts().catch(() => 0),
          getTotalPartyBalance("customer").catch(() => 0),
          maySeePurchases() ? getTotalPartyBalance("supplier").catch(() => 0) : null,
          getTodaySummary().catch((e) => { console.error("Dashboard: today figures failed", e); return EMPTY_TODAY; }),
          getLowStockProducts(8).catch(() => [] as LowStockRow[]),
          getRecentInvoices(6).catch(() => [] as RecentInvoiceRow[]),
          getTopSellingProducts(5).catch(() => [] as TopProductRow[]),
          getInventoryByCategory().catch(() => [] as InventoryCategoryRow[]),
        ]);
      setStats({ customers, suppliers, products, customerReceivable, supplierPayable });
      setToday(todaySummary);
      setLowStock(low);
      setRecentInvoices(recent);
      setTopProducts(top);
      setCategories(cats);
    })();
  }, [tenantIdGS]);

  const now = new Date();
  const dateLabel = now.toLocaleDateString("en-PK", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const [logo, setLogo] = useState<string | null>(null);
  useEffect(() => {
    if (tauriReady) void loadLogo().then(setLogo).catch(() => undefined);
  }, [tauriReady]);

  return (
    <div className="space-y-5 pb-8">

      {/* ── Header ── */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-4">
          {logo && (
            <div className="flex h-14 max-w-[9rem] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white p-1.5 shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={logo} alt="" className="max-h-full max-w-full object-contain" />
            </div>
          )}
          <div>
            <p className="text-[11px] font-medium uppercase tracking-widest text-neutral-400">{dateLabel}</p>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-neutral-900">
              {sessionTenantGS?.name ?? "Dashboard"}
            </h1>
          </div>
        </div>
        {!tauriReady && (
          <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs text-amber-700">
            Browser preview — no live data
          </span>
        )}
      </div>

      {/* ── Quick Actions ── */}
      <div className="flex flex-col gap-3 sm:flex-row">
        <QuickAction
          icon={FileText}
          label="New Invoice"
          sub="Ctrl + N  ·  Create a sale"
          color="#10b981"
          onClick={() => openNew("invoice")}
        />
        <QuickAction
          icon={ShoppingCart}
          label="New Purchase"
          sub="Record stock purchase"
          color="#3b82f6"
          onClick={() => canOpenKind("purchase") && openNew("purchase")}
        />
      </div>

      {/* ── KPI row 1: Today ── */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiCard label="Today's Sales"  value={today.sales}        money delay={0}    accent="#10b981" />
        <KpiCard label="Invoices Today" value={today.invoiceCount}       delay={0.04} />
        <KpiCard label="Cash In"        value={today.cashIn}       money delay={0.08} accent="#3b82f6" />
        <KpiCard label="Cash Out"       value={today.cashOut}      money delay={0.12} accent="#f43f5e" />
      </div>

      {/* ── KPI row 2: Balances ── */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiCard label="Receivable" value={stats.customerReceivable} money delay={0.16} accent="#8b5cf6" />
        <KpiCard label="Payable"    value={stats.supplierPayable}    money delay={0.20} accent="#f97316" />
        <KpiCard label="Products"   value={stats.products}                 delay={0.24} />
        <KpiCard label="Expenses"   value={today.expenses}          money delay={0.28} accent="#f43f5e" />
      </div>

      <SalesCharts tenantId={tenantIdGS} />

      {/* ── Main 3-col ── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">

        {/* Category breakdown */}
        <Card
          title="Stock by Category"
          badge={categories.reduce((s, r) => s + r.product_count, 0)}
          href="/products"
        >
          <CategoryChart data={categories} />
        </Card>

        {/* Low stock */}
        <Card title="Low Stock Alert" badge={lowStock.length} href="/stock">
          {lowStock.length === 0 ? (
            <p className="py-4 text-center text-xs text-neutral-400">All products sufficiently stocked.</p>
          ) : (
            <div className="flex flex-col divide-y divide-neutral-50">
              {lowStock.map((p) => (
                <div key={p.id} className="flex items-center justify-between py-2 first:pt-0 last:pb-0">
                  <p className="truncate text-xs font-medium text-neutral-800">{p.name}</p>
                  <span className="ml-3 shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                    {p.avail_qty} left
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Top selling */}
        <Card title="Top Selling Products" href="/reports/product-sales">
          {topProducts.length === 0 ? (
            <p className="py-4 text-center text-xs text-neutral-400">No sales data yet.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {topProducts.map((p, i) => {
                const maxSales = topProducts[0]?.sales ?? 1;
                const pct = (p.sales / maxSales) * 100;
                return (
                  <div key={p.id}>
                    <div className="mb-1 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold text-neutral-300">#{i + 1}</span>
                        <span className="truncate max-w-[150px] text-xs font-medium text-neutral-800">{p.name}</span>
                      </div>
                      <span className="text-xs text-neutral-500">{p.qty} sold</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-100">
                      <motion.div
                        initial={{ scaleX: 0 }}
                        animate={{ scaleX: 1 }}
                        transition={{ delay: 0.3 + i * 0.05, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                        className="h-full origin-left rounded-full"
                        style={{ width: `${pct}%`, background: "var(--accent)" }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* ── Recent Invoices ── */}
      <Card title="Recent Invoices" href="/invoices">
        {recentInvoices.length === 0 ? (
          <p className="py-4 text-center text-xs text-neutral-400">No invoices yet.</p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {recentInvoices.map((inv) => (
              <div
                key={inv.id}
                className="flex items-center justify-between rounded-xl border border-neutral-100 px-3 py-2.5"
              >
                <div>
                  <p className="text-xs font-semibold text-neutral-800">{invoiceLabel(inv)} · {inv.customer_name}</p>
                  <p className="text-[10px] text-neutral-400">{inv.date}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-semibold text-neutral-900">Rs {inv.total.toLocaleString()}</p>
                  {inv.balance > 0 && (
                    <p className="text-[10px] text-rose-500">Due Rs {inv.balance.toLocaleString()}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* ── Footer counts ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Link href="/customers" className="flex items-center justify-between rounded-xl bg-white px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.04] hover:shadow-md transition-shadow">
          <span className="text-xs font-medium text-neutral-500">Customers</span>
          <span className="text-sm font-bold text-neutral-900">{stats.customers}</span>
        </Link>
        <Link href="/suppliers" className="flex items-center justify-between rounded-xl bg-white px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.04] hover:shadow-md transition-shadow">
          <span className="text-xs font-medium text-neutral-500">Suppliers</span>
          <span className="text-sm font-bold text-neutral-900">{stats.suppliers}</span>
        </Link>
        <Link href="/products" className="flex items-center justify-between rounded-xl bg-white px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.04] hover:shadow-md transition-shadow">
          <span className="text-xs font-medium text-neutral-500">Products</span>
          <span className="text-sm font-bold text-neutral-900">{stats.products}</span>
        </Link>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════════════════════════════════════ */
function GeneralDashboard() {
  const [stats, setStats] = useState<DashboardStats>(EMPTY_STATS);
  const [today, setToday] = useState<TodaySummary>(EMPTY_TODAY);
  const [lowStock, setLowStock] = useState<LowStockRow[]>([]);
  const [expiring, setExpiring] = useState<ExpiringBatchRow[]>([]);
  const [recentInvoices, setRecentInvoices] = useState<RecentInvoiceRow[]>([]);
  const [topProducts, setTopProducts] = useState<TopProductRow[]>([]);
  const [unitBreakdown, setUnitBreakdown] = useState<InventoryUnitRow[]>([]);
  const tauriReady = useIsTauri();
  const { openNew } = useFormTabs();
  const sessionTenant = useAuthStore((s) => s.currentTenant);
  const tenantId = sessionTenant?.id ?? null;
  // Contractors with PRA: this year's GST (FBR invoices) and PST (PRA invoices).
  const praIntegrated = usePraContractor().integrated;
  const [yearTax, setYearTax] = useState({ gst: 0, pst: 0 });
  useEffect(() => {
    if (praIntegrated && isTauri()) void getYearTaxTotals().then(setYearTax).catch((e) => console.error("Dashboard: year tax failed", e));
  }, [praIntegrated, tenantId]);

  useEffect(() => {
    if (!isTauri()) return;
    if (!tenantId) return;
    (async () => {
      const [customers, suppliers, products, customerReceivable, supplierPayable, todaySummary, low, exp, recent, top, units] =
        await Promise.all([
          count("customers", true).catch(() => 0),
          count("suppliers", true).catch(() => 0),
          countProducts().catch(() => 0),
          getTotalPartyBalance("customer").catch(() => 0),
          maySeePurchases() ? getTotalPartyBalance("supplier").catch(() => 0) : null,
          getTodaySummary().catch((e) => { console.error("Dashboard: today figures failed", e); return EMPTY_TODAY; }),
          getLowStockProducts(8).catch(() => [] as LowStockRow[]),
          getExpiringSoonBatches(180, 12).catch(() => [] as ExpiringBatchRow[]),
          getRecentInvoices(6).catch(() => [] as RecentInvoiceRow[]),
          getTopSellingProducts(5).catch(() => [] as TopProductRow[]),
          getInventoryByUnitType().catch(() => [] as InventoryUnitRow[]),
        ]);
      setStats({ customers, suppliers, products, customerReceivable, supplierPayable });
      setToday(todaySummary);
      setLowStock(low);
      setExpiring(exp);
      setRecentInvoices(recent);
      setTopProducts(top);
      setUnitBreakdown(units);
    })();
  }, [tenantId]);

  const now = new Date();
  const dateLabel = now.toLocaleDateString("en-PK", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const [logo, setLogo] = useState<string | null>(null);
  useEffect(() => {
    if (tauriReady) void loadLogo().then(setLogo).catch(() => undefined);
  }, [tauriReady]);

  return (
    <div className="space-y-5 pb-8">
      {/* ── Header ── */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-4">
          {logo && (
            <div className="flex h-14 max-w-[9rem] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white p-1.5 shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={logo} alt="" className="max-h-full max-w-full object-contain" />
            </div>
          )}
          <div>
            <p className="text-[11px] font-medium uppercase tracking-widest text-neutral-400">{dateLabel}</p>
            <h1 className="mt-0.5 text-2xl font-bold tracking-tight text-neutral-900">
              {sessionTenant?.name ?? "Dashboard"}
            </h1>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isPharmacyFamilyType(sessionTenant?.businessType) && <PharmacyDayPopup />}
          {hasSharedCatalogAccess(sessionTenant?.businessType) && <CatalogPricePopup />}
          {!tauriReady && (
            <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs text-amber-700">
              Browser preview {"\u2014"} no live data
            </span>
          )}
          <button
            type="button"
            onClick={() => openNew("invoice")}
            className="flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition active:scale-95"
            style={{ background: "linear-gradient(135deg,#059669,#10b981)" }}
          >
            <FileText size={16} />
            New Invoice
          </button>
          <button
            type="button"
            onClick={() => canOpenKind("purchase") && openNew("purchase")}
            className="flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition active:scale-95"
            style={{ background: "linear-gradient(135deg,#2563eb,#3b82f6)" }}
          >
            <ShoppingCart size={16} />
            New Purchase
          </button>
        </div>
      </div>

      {/* ── KPI row 1: Today's financials ── */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiCard label="Today's Sales"   value={today.sales}         money delay={0}    accent="#10b981" />
        <KpiCard label="Invoices Today"  value={today.invoiceCount}         delay={0.04} />
        <KpiCard label="Cash In"         value={today.cashIn}        money delay={0.08} accent="#3b82f6" />
        <KpiCard label="Cash Out"        value={today.cashOut}       money delay={0.12} accent="#f43f5e" />
      </div>

      {/* ── KPI row 2: Master data ── */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <KpiCard label="Receivable"  value={stats.customerReceivable} money delay={0.16} accent="#8b5cf6" />
        <KpiCard label="Payable"     value={stats.supplierPayable}    money delay={0.20} accent="#f97316" />
        <KpiCard label="Products"    value={stats.products}                 delay={0.24} />
        <KpiCard label="Expenses"    value={today.expenses}          money delay={0.28} accent="#f43f5e" />
      </div>

      <SalesCharts tenantId={tenantId} />

      {/* ── Contractors with PRA: the year's sales tax by authority ── */}
      {praIntegrated && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <KpiCard label={`GST of ${now.getFullYear()}`} value={yearTax.gst} money delay={0.32} accent="#006633" sub="FBR: General and Medicine invoices, after returns" />
          <KpiCard label={`PST of ${now.getFullYear()}`} value={yearTax.pst} money delay={0.36} accent="#1d4ed8" sub="PRA: PRA invoices, after returns" />
        </div>
      )}

      {/* ── Main content ── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">

        {/* Inventory breakdown donut */}
        <Card title="Inventory Breakdown" badge={unitBreakdown.reduce((s, r) => s + r.product_count, 0)} href="/products">
          <BreakdownWheel centerLabel="Products" empty="No inventory data" data={unitBreakdown.map((r) => ({ label: r.unit_type, value: r.product_count }))} />
        </Card>

        {/* Expiring in 6 months */}
        <Card title="Expiring Within 6 Months" badge={expiring.length} href="/stock">
          {expiring.length === 0 ? (
            <p className="py-4 text-center text-xs text-neutral-400">No batches expiring soon.</p>
          ) : (
            <div className="flex flex-col divide-y divide-neutral-50">
              {expiring.map((b) => (
                <div key={b.id} className="flex items-center justify-between py-2 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-neutral-800">{b.product_name}</p>
                    {b.batch_no && <p className="text-[10px] text-neutral-400">Batch: {b.batch_no}</p>}
                  </div>
                  <div className="ml-3 flex shrink-0 flex-col items-end gap-0.5">
                    <ExpiryBadge dateStr={b.expiry_date} />
                    <span className="text-[10px] text-neutral-400">{b.qty} units</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Low stock */}
        <Card title="Low Stock Alert" badge={lowStock.length} href="/stock">
          {lowStock.length === 0 ? (
            <p className="py-4 text-center text-xs text-neutral-400">All products sufficiently stocked.</p>
          ) : (
            <div className="flex flex-col divide-y divide-neutral-50">
              {lowStock.map((p) => (
                <div key={p.id} className="flex items-center justify-between py-2 first:pt-0 last:pb-0">
                  <p className="truncate text-xs font-medium text-neutral-800">{p.name}</p>
                  <span className="ml-3 shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">
                    {p.avail_qty} left
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* ── Bottom row ── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">

        {/* Recent invoices */}
        <Card title="Recent Invoices" href="/invoices">
          {recentInvoices.length === 0 ? (
            <p className="py-4 text-center text-xs text-neutral-400">No invoices yet.</p>
          ) : (
            <div className="flex flex-col divide-y divide-neutral-50">
              {recentInvoices.map((inv) => (
                <div key={inv.id} className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                  <div>
                    <p className="text-xs font-semibold text-neutral-800">{invoiceLabel(inv)} · {inv.customer_name}</p>
                    <p className="text-[10px] text-neutral-400">{inv.date}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-semibold text-neutral-900">Rs {inv.total.toLocaleString()}</p>
                    {inv.balance > 0 && (
                      <p className="text-[10px] text-rose-500">Due Rs {inv.balance.toLocaleString()}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Top selling */}
        <Card title="Top Selling Products" href="/reports/product-sales">
          {topProducts.length === 0 ? (
            <p className="py-4 text-center text-xs text-neutral-400">No sales data yet.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {topProducts.map((p, i) => {
                const maxSales = topProducts[0]?.sales ?? 1;
                const pct = (p.sales / maxSales) * 100;
                return (
                  <div key={p.id}>
                    <div className="mb-1 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-bold text-neutral-300">#{i + 1}</span>
                        <span className="text-xs font-medium text-neutral-800 truncate max-w-[160px]">{p.name}</span>
                      </div>
                      <span className="text-xs text-neutral-500">{p.qty} sold</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-100">
                      <motion.div
                        initial={{ scaleX: 0 }}
                        animate={{ scaleX: 1 }}
                        transition={{ delay: 0.3 + i * 0.05, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
                        className="h-full origin-left rounded-full"
                        style={{ width: `${pct}%`, background: "var(--accent)" }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* ── Quick counts footer ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Link href="/customers" className="flex items-center justify-between rounded-xl bg-white px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.04] hover:shadow-md transition-shadow">
          <span className="text-xs font-medium text-neutral-500">Customers</span>
          <span className="text-sm font-bold text-neutral-900">{stats.customers}</span>
        </Link>
        <Link href="/suppliers" className="flex items-center justify-between rounded-xl bg-white px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.04] hover:shadow-md transition-shadow">
          <span className="text-xs font-medium text-neutral-500">Suppliers</span>
          <span className="text-sm font-bold text-neutral-900">{stats.suppliers}</span>
        </Link>
        <Link href="/products" className="flex items-center justify-between rounded-xl bg-white px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.06)] ring-1 ring-black/[0.04] hover:shadow-md transition-shadow">
          <span className="text-xs font-medium text-neutral-500">Products</span>
          <span className="text-sm font-bold text-neutral-900">{stats.products}</span>
        </Link>
      </div>
    </div>
  );
}
