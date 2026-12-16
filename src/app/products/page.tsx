"use client";

import { STANDALONE } from "@/lib/edition";
import { useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Field";
import { Modal } from "@/components/ui/Modal";
import { ChevronLeft, ChevronRight, PackagePlus } from "lucide-react";
import { addProductStock } from "@/lib/repo/stock";
import { businessType } from "@/config/businessTypes";
import { isPharmacyFamilyType } from "@/lib/catalogAccess";
import { useAuthStore } from "@/store/authStore";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { ProductFormModal } from "@/components/products/ProductFormModal";
import { ProductImportModal } from "@/components/products/ProductImportModal";
import { PRODUCT_IMPORT_HEADERS } from "@/lib/productImport";
import { listProductsForGrid, listProductsPage, productsRepo, PRODUCT_PAGE_SIZE, type ProductListRow, type ProductPageRow } from "@/lib/repo/products";
import { isTauri, useIsTauri } from "@/lib/platform";
import { exportCsv, downloadCsv, buildCsv } from "@/lib/csv";
import { useCan } from "@/lib/actionPermissions";
import type { Product } from "@/lib/types";
import { FormError } from "@/components/ui/FormError";
import { useFindFromSearch } from "@/lib/haseena/findOnPage";
import { notify } from "@/lib/notify";

export default function ProductsPage() {
  const [rows, setRows] = useState<ProductPageRow[]>([]);
  // Which page of the list, and whether another follows.
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [search, setSearch] = useState("");
  useFindFromSearch(setSearch);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  // Import / export / sample file: on for every business (the Super Admin can switch it off for one).
  const canCsv = useCan("products.csv");

  // Contractors top up stock by hand per item, here as on the Stock page.
  const sessionTenant = useAuthStore((s) => s.currentTenant);
  const isPharmacyTenant = isPharmacyFamilyType(sessionTenant?.businessType);
  const canTopUp = businessType(sessionTenant?.businessType).id === "contractor" && !sessionTenant?.sourceTenantId;
  const [topUp, setTopUp] = useState<ProductListRow | null>(null);
  const [topUpQty, setTopUpQty] = useState("");
  const [topUpPrice, setTopUpPrice] = useState("");
  const [topUpError, setTopUpError] = useState<string | null>(null);
  const [topUpSaving, setTopUpSaving] = useState(false);

  async function saveTopUp() {
    if (!topUp) return;
    const qty = Number(topUpQty);
    if (!(qty > 0)) return setTopUpError("Enter a quantity greater than 0.");
    setTopUpSaving(true);
    setTopUpError(null);
    try {
      await addProductStock(topUp.id, qty, Number(topUpPrice) || undefined);
      setTopUp(null);
      void reload();
    } catch (e) {
      setTopUpError(e instanceof Error ? e.message : String(e));
    } finally {
      setTopUpSaving(false);
    }
  }

  /** Only the newest request fills the list: a slower, older one is dropped. */
  const asked = useRef(0);
  async function reload() {
    if (!isTauri()) {
      setLoading(false);
      return;
    }
    const mine = ++asked.current;
    setLoading(true);
    try {
      const found = await listProductsPage({ search, page });
      if (asked.current !== mine) return;
      setRows(found.rows);
      setMore(found.more);
      setLoadError(null);
    } catch (e) {
      if (asked.current !== mine) return;
      setRows([]);
      setMore(false);
      setLoadError(`Could not load the products: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (asked.current === mine) setLoading(false);
    }
  }

  // A new search starts at the first page; typing is waited for briefly.
  useEffect(() => { setPage(0); }, [search]);
  useEffect(() => {
    const wait = setTimeout(() => void reload(), search.trim() ? 220 : 0);
    return () => clearTimeout(wait);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, page, sessionTenant?.id]);

  /** Every matching product, not just the page on screen. */
  async function exportAll(headers: string[]) {
    setExporting(true);
    try {
      const words = search.toLowerCase().split(/\s+/).filter(Boolean);
      const all = (await listProductsForGrid()).filter((r) => words.every((w) => `${r.name}\n${r.description ?? ""}\n${r.barcode ?? ""}\n${r.company_name ?? ""}`.toLowerCase().includes(w)));
      exportCsv(
        `products-${new Date().toISOString().slice(0, 10)}.csv`,
        headers,
        all.map((r) => [r.barcode, r.name, r.company_name, r.category_name, isPharmacyTenant ? r.description : r.sub_category_name, r.base_unit_name, r.avail_qty, r.sale_price, r.hs_code])
      );
    } catch (e) {
      notify(`Could not export the products: ${e instanceof Error ? e.message : String(e)}`, "error");
    } finally {
      setExporting(false);
    }
  }

  async function openEdit(id: string) {
    const product = await productsRepo.get(id);
    setEditingProduct(product);
    setEditingId(id);
    setModalOpen(true);
  }

  /** Available stock as the list shows it (in the secondary unit when the item is packed). */
  const availText = (r: ProductListRow) => {
    const packing = r.packing || 1;
    if (r.secondary_unit_id && packing > 1) return `${r.avail_qty * packing} ${r.secondary_unit_name ?? ""}`.trim();
    return `${r.avail_qty} ${r.base_unit_name ?? ""}`.trim();
  };

  const wraps = "!whitespace-normal break-words";
  const allColumns: Column<ProductPageRow>[] = [
    {
      header: "FBR",
      render: (r) => {
        const hasFbr = !!(r.hs_code && r.fbr_sale_type && r.fbr_uom);
        return (
          <div className="flex items-center justify-center">
            <div
              title={hasFbr ? `HS: ${r.hs_code} | ${r.fbr_sale_type}` : "FBR data incomplete — click to edit"}
              className={`h-2.5 w-2.5 rounded-full ${hasFbr ? "bg-emerald-500" : "bg-rose-500"}`}
            />
          </div>
        );
      },
    },
    { header: "Barcode", render: (r) => <span className="tabular-nums">{r.barcode ?? "—"}</span> },
    {
      header: "Product",
      className: `${wraps} w-[38%] min-w-[15rem]`,
      render: (r) => (
        <div>
          <p className="text-base font-bold leading-snug text-neutral-900">{r.name}</p>
          <p className="mt-0.5 text-xs leading-snug text-neutral-500">
            {[r.category_name ?? "No category", r.company_name ?? "No company", r.distributor ?? "No distributor yet"].map((part, i) => (
              <span key={i} className="inline-block"><span title={["Category", "Company", "Distributor"][i]}>{part}</span>{i < 2 && <span aria-hidden="true" className="px-1 text-neutral-300">|</span>}</span>
            ))}
          </p>
        </div>
      ),
    },
    ...(isPharmacyTenant
      ? [{ header: "Generic Name / Description", className: `${wraps} w-[24%] min-w-[10rem]`, render: (r: ProductPageRow) => r.description ?? "—" }]
      : [{ header: "Sub Category", className: wraps, render: (r: ProductPageRow) => r.sub_category_name ?? "—" }]),
    { header: "UOM", render: (r) => r.base_unit_name ?? "—" },
    {
      header: "Avail Qty",
      render: (r) => availText(r),
    },
    { header: "Sale Price", render: (r) => (r.sale_price != null ? r.sale_price.toFixed(2) : "—") },
    { header: "HS Code", render: (r) => r.hs_code ?? "—" },
    ...(canTopUp ? [{
      header: "Stock",
      render: (r: ProductPageRow) => (
        <button
          type="button"
          title="Add stock to this item"
          onClick={(e) => {
            e.stopPropagation();
            setTopUp(r);
            setTopUpQty("");
            setTopUpPrice("");
            setTopUpError(null);
          }}
          className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50"
        >
          <PackagePlus size={15} /> Add
        </button>
      ),
    }] : []),
  ];
  // Mavin Pharmacy Offline has no FBR: no FBR status or HS code columns.
  const columns = STANDALONE ? allColumns.filter((c) => c.header !== "FBR" && c.header !== "HS Code") : allColumns;

  const tauriReady = useIsTauri();

  return (
    <div>
      <PageHeader
        title="Product Details"
        actions={
          <>
            <Button
              variant="primary"
              onClick={() => {
                setEditingId(null);
                setEditingProduct(null);
                setModalOpen(true);
              }}
            >
              Add
            </Button>
            {canCsv && <Button className="max-sm:hidden"
              loading={exporting}
              onClick={() => void exportAll(["Barcode","Product Name","Company","Category",isPharmacyTenant ? "Generic Name / Description" : "Sub Category","UOM","Avail Qty","Sale Price","HS Code"])}
            >
              Export CSV
            </Button>}
            {canCsv && <Button className="max-sm:hidden"
              onClick={() => {
                const sample = [
                  ["PARACETAMOL 500MG TAB","PARACETAMOL","5000168002658","GSK","Analgesics","Tablets","Tablet","4.20","5.00","4.50","5.50","3004.9090","10","0"],
                  ["AMOXICILLIN 250MG CAP","AMOXICILLIN","5000168007553","Pharmatec","Antibiotics","Capsules","Capsule","12.00","15.00","13.50","16.00","3004.2090","14","0"],
                  ["(* = required)","","","","","","","","","","","","",""],
                ];
                downloadCsv("products-import-sample.csv", buildCsv(PRODUCT_IMPORT_HEADERS, sample));
              }}
            >
              Sample File
            </Button>}
            {canCsv && <Button className="max-sm:hidden" onClick={() => setImportOpen(true)} disabled={!tauriReady}>
              Import CSV
            </Button>}
            <Button onClick={() => void reload()}>Refresh</Button>
          </>
        }
      />

      <div className="mb-3 flex items-center gap-2 rounded-xl bg-white px-2 py-2 shadow-[0_1px_4px_rgba(0,0,0,0.07)] ring-1 ring-black/[0.04] sm:rounded-2xl sm:px-4 sm:py-2.5">
        <Input
          placeholder={isPharmacyTenant ? "Search by product, generic name, barcode or company..." : "Search by product, barcode or company..."}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-md"
        />
      </div>

      {!tauriReady ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Run inside the desktop app (<code>npm run tauri dev</code>) to see live product data.
        </div>
      ) : (
        <>
        <FormError message={loadError} className="mb-3" />
        <DataTable
          fit
          loading={loading}
          emptyMessage={search.trim() ? "No product matches." : "No products yet."}
          columns={columns}
          rows={rows}
          onRowClick={(r) => void openEdit(r.id)}
          mobile={(r) => ({
            title: r.name,
            meta: <>
              <span className="w-full">{[r.category_name, r.company_name, r.distributor].filter(Boolean).join(" | ") || "No category or company"}</span>
              {r.avail_qty > 0
                ? <span className="tabular-nums">Avail {availText(r)}</span>
                : <span className="font-medium text-rose-600">Out of stock</span>}
            </>,
            value: r.sale_price != null ? `Rs ${r.sale_price.toFixed(2)}` : "—",
            actions: [
              { label: "Edit", onClick: () => void openEdit(r.id) },
              ...(canTopUp ? [{ label: "Add stock", onClick: () => { setTopUp(r); setTopUpQty(""); setTopUpPrice(""); setTopUpError(null); } }] : []),
            ],
          })}
        />
        </>
      )}

      {tauriReady && (page > 0 || more) && (
        <nav aria-label="Product pages" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-neutral-600">
          <span className="tabular-nums">{rows.length ? `Products ${page * PRODUCT_PAGE_SIZE + 1} to ${page * PRODUCT_PAGE_SIZE + rows.length}` : "No more products"}</span>
          <span className="flex items-center gap-2">
            <Button disabled={page === 0 || loading} onClick={() => setPage((x) => Math.max(0, x - 1))}><ChevronLeft size={15} aria-hidden="true" />Previous</Button>
            <span className="tabular-nums">Page {page + 1}</span>
            <Button disabled={!more || loading} onClick={() => setPage((x) => x + 1)}>Next<ChevronRight size={15} aria-hidden="true" /></Button>
          </span>
        </nav>
      )}

      {topUp && (
        <Modal title="Add Stock" onClose={() => setTopUp(null)} width="max-w-sm">
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void saveTopUp();
            }}
          >
            <div className="rounded-lg bg-neutral-50 px-3 py-2 text-sm">
              <p className="font-medium text-neutral-800">{topUp.name}</p>
              <p className="text-xs text-neutral-500">
                In stock: {topUp.avail_qty} {topUp.base_unit_name ?? ""}
              </p>
            </div>
            <Field label={`Quantity to add${topUp.base_unit_name ? ` (${topUp.base_unit_name})` : ""}`} required>
              <Input type="number" min="0" step="any" value={topUpQty} onChange={(e) => setTopUpQty(e.target.value)} autoFocus required />
            </Field>
            <Field label="Purchase price / item (optional)">
              <Input type="number" min="0" step="any" value={topUpPrice} onChange={(e) => setTopUpPrice(e.target.value)} />
            </Field>
            <FormError message={topUpError} />
            <div className="form-actions">
              <Button type="button" onClick={() => setTopUp(null)}>
                Cancel
              </Button>
              <Button loading={topUpSaving} type="submit" variant="primary" disabled={topUpSaving}>
                {topUpSaving ? "Saving..." : "Add Stock"}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {importOpen && <ProductImportModal onClose={() => setImportOpen(false)} onDone={() => void reload()} />}

      {modalOpen && (
        <ProductFormModal
          product={editingId ? editingProduct : null}
          onClose={() => setModalOpen(false)}
          onSaved={() => {
            setModalOpen(false);
            void reload();
          }}
        />
      )}
    </div>
  );
}
