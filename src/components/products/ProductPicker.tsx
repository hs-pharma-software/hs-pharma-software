"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Input } from "@/components/ui/Field";
import { looksLikeBarcode, searchProductsByNameOrBarcode } from "@/lib/repo/products";
import { notify } from "@/lib/notify";
import type { Product } from "@/lib/types";
import { ScanButton } from "@/components/haseena/CameraScanner";

export interface ProductPickerHandle {
  focus: () => void;
}

/** Typeahead "Barcode/Product Name" input used across Stock, Orders,
 * Purchases and Invoices \u2014 mirrors the reference app's product search box.
 * Supports arrow-key navigation through suggestions and Enter to select. */
export const ProductPicker = forwardRef<
  ProductPickerHandle,
  {
    onSelect: (product: Product) => void;
    placeholder?: string;
    autoFocus?: boolean;
    /** Lists a PRA contractor's services instead of products. */
    services?: boolean;
  }
>(function ProductPicker({ onSelect, placeholder = "Type to search...", autoFocus, services = false }, ref) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Product[]>([]);
  const [activeIdx, setActiveIdx] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useImperativeHandle(ref, () => ({
    focus: () => inputRef.current?.focus(),
  }));

  /** Only the answer to the newest search is shown: an older, slower one is dropped. */
  const asked = useRef(0);
  const shownFor = useRef("");

  useEffect(() => {
    const mine = ++asked.current;
    if (!query.trim()) {
      setResults([]);
      setActiveIdx(-1);
      shownFor.current = "";
      return;
    }
    // A whole barcode is looked up at once; typed words after a short pause.
    const t = setTimeout(() => {
      void searchProductsByNameOrBarcode(query, { services }).then((r) => {
        if (asked.current !== mine) return;
        shownFor.current = query;
        setResults(r);
        setActiveIdx(-1);
      }).catch((e) => {
        if (asked.current === mine) notify(`The product search failed: ${e instanceof Error ? e.message : String(e)}`, "error");
      });
    }, looksLikeBarcode(query) ? 0 : 180);
    return () => clearTimeout(t);
  }, [query, services]);

  // Scroll highlighted item into view whenever activeIdx changes.
  useEffect(() => {
    if (activeIdx < 0 || !listRef.current) return;
    const child = listRef.current.children[activeIdx] as HTMLElement | undefined;
    child?.scrollIntoView({ block: "nearest" });
  }, [activeIdx]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    // A scanner types the code and presses Enter before the list has appeared.
    if (e.key === "Enter" && !services && looksLikeBarcode(query) && shownFor.current !== query) {
      e.preventDefault();
      void scanned(query.trim());
      return;
    }
    if (results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && activeIdx >= 0) {
      e.preventDefault();
      const p = results[activeIdx];
      onSelect(p);
      setQuery("");
      setResults([]);
      setActiveIdx(-1);
    }
  }

  // A code from a scanner or the camera: the one product with that barcode (the
  // business's own before the catalogue's) is added at once.
  async function scanned(code: string) {
    const mine = ++asked.current;
    let found: Product[] = [];
    try {
      found = await searchProductsByNameOrBarcode(code, { services });
    } catch (e) {
      return notify(`The barcode could not be looked up: ${e instanceof Error ? e.message : String(e)}`, "error");
    }
    if (asked.current !== mine) return;
    const exact = found.filter((p) => p.barcode === code);
    const own = exact.filter((p) => p.tenant_id);
    const one = own.length === 1 ? own[0] : exact.length === 1 ? exact[0] : null;
    if (one) return select(one);
    if (!exact.length) notify(`No product has the barcode ${code}.`, "error");
    shownFor.current = code;
    setQuery(code);
    setResults(found);
    inputRef.current?.focus();
  }

  function select(p: Product) {
    onSelect(p);
    setQuery("");
    setResults([]);
    setActiveIdx(-1);
  }

  return (
    <div className="relative">
      <div className="flex gap-1.5">
        <Input
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          autoFocus={autoFocus}
        />
        {!services && <ScanButton onCode={(code) => void scanned(code)} />}
      </div>
      {results.length > 0 && (
        <div
          ref={listRef}
          className="absolute z-10 mt-1 max-h-52 w-full overflow-y-auto rounded-md border border-neutral-200 bg-white shadow-lg"
        >
          {results.map((p, i) => (
            <button
              type="button"
              key={p.id}
              onClick={() => select(p)}
              className={`block w-full px-3 py-1.5 text-left text-sm ${
                i === activeIdx
                  ? "bg-amber-100 text-amber-900"
                  : "hover:bg-amber-50"
              }`}
            >
              {p.name} {p.barcode ? `(${p.barcode})` : ""}
              {services && p.pct_code ? <span className="ml-2 font-mono text-xs text-neutral-500">PCT {p.pct_code}</span> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
});
