"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * Row selection for the contacts list — the state behind the checkboxes and the
 * bulk-action bar.
 *
 * OPTIONAL BY DESIGN. `useContactsSelection()` returns null when no provider is
 * mounted, and `ContactsTable` then renders exactly as it did before: no
 * checkbox column, no bar. That is what lets /segments/[id] keep rendering the
 * same table without adopting bulk actions it has no route for (its members are
 * already a hand-picked list with its own remove button).
 *
 * Selection is PAGE-SCOPED and deliberately not persisted. "Select all 2,847"
 * across an offset-paginated list is a promise the UI cannot keep — the next
 * page is a different query result — and a selection that survived a filter
 * change would act on contacts the operator can no longer see.
 */
export interface ContactsSelection {
  selected: Set<string>;
  count: number;
  toggle: (key: string) => void;
  /** Replace the whole selection — the header checkbox selects/clears a page. */
  replace: (keys: string[]) => void;
  clear: () => void;
}

const Ctx = createContext<ContactsSelection | null>(null);

/** Null when the table is rendered outside a provider — see the note above. */
export function useContactsSelection(): ContactsSelection | null {
  return useContext(Ctx);
}

/** Shared empty set, so a stale selection reads as empty without allocating a
 *  new Set on every render (which would also break the useMemo below). */
const NONE: ReadonlySet<string> = new Set<string>();

export function ContactsSelectionProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const queryKey = `${pathname}?${params.toString()}`;

  // The selection is STAMPED with the query it was made against, rather than
  // cleared by an effect when that query changes. An effect would fire after a
  // render in which the old selection was still live — one frame in which the
  // bar offers to tag rows that are no longer on screen — and setState inside
  // an effect body is a cascading render besides. Stamping makes staleness a
  // render-time fact: a selection made against a different query IS empty, at
  // the first render rather than the second.
  const [stamped, setStamped] = useState<{ key: string; selected: Set<string> }>(() => ({
    key: queryKey,
    selected: new Set(),
  }));

  const selected = stamped.key === queryKey ? stamped.selected : (NONE as Set<string>);

  const toggle = useCallback(
    (key: string) => {
      setStamped((prev) => {
        const base = prev.key === queryKey ? prev.selected : NONE;
        const next = new Set(base);
        if (!next.delete(key)) next.add(key);
        return { key: queryKey, selected: next };
      });
    },
    [queryKey],
  );

  const replace = useCallback(
    (keys: string[]) => setStamped({ key: queryKey, selected: new Set(keys) }),
    [queryKey],
  );
  const clear = useCallback(() => setStamped({ key: queryKey, selected: new Set() }), [queryKey]);

  const value = useMemo<ContactsSelection>(
    () => ({ selected, count: selected.size, toggle, replace, clear }),
    [selected, toggle, replace, clear],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
