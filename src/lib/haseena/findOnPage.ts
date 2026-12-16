"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/** A search result opens its page with the search box already filled in. */
let waiting: { path: string; text: string } | null = null;
const listeners = new Set<() => void>();
const clean = (p: string) => p.replace(/\/+$/, "") || "/";

export function findOnPage(path: string, text: string): void {
  waiting = { path: clean(path), text };
  listeners.forEach((l) => l());
}

/** Used by a list page: `useFindFromSearch(setSearch)`. */
export function useFindFromSearch(set: (text: string) => void): void {
  const path = clean(usePathname() ?? "/");
  useEffect(() => {
    const take = () => {
      if (!waiting || waiting.path !== path) return;
      const { text } = waiting;
      waiting = null;
      set(text);
    };
    take();
    listeners.add(take);
    return () => { listeners.delete(take); };
  }, [path, set]);
}
