"use client";

import { useEffect, useState } from "react";
import type { Product } from "./types";

/**
 * Product search against the local store mirror.
 *
 * BROWSABLE, not search-only. This used to bail on an empty query and hide the
 * dropdown, so clicking into the box showed nothing at all — there was no way
 * to see what you sell without already knowing its name, and the operator has
 * to pick from the catalogue, not recall it. The endpoint has always answered
 * an empty term with the best sellers; only the client refused to ask.
 */
export interface ProductSearch {
  query: string;
  setQuery: (q: string) => void;
  results: Product[];
  open: boolean;
  setOpen: (o: boolean) => void;
}

export function useProductSearch(): ProductSearch {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Product[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    // No debounce on the opening list — it is one request with a stable URL, and
    // waiting 250ms to show anything is what makes a picker feel broken.
    const t = setTimeout(
      async () => {
        try {
          const res = await fetch(`/api/orders/products?q=${encodeURIComponent(q)}&limit=${q ? 20 : 50}`);
          if (res.ok) setResults((await res.json()).products ?? []);
        } catch {
          /* search is best-effort */
        }
      },
      q ? 250 : 0,
    );
    return () => clearTimeout(t);
  }, [query, open]);

  return { query, setQuery, results, open, setOpen };
}
