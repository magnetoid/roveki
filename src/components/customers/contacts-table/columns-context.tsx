"use client";

/**
 * Which columns are visible, shared between the table and the Columns button
 * that opens the drawer. Persisted per user, so the set survives a reload.
 */
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { RiListCheck2, RiRefreshLine } from "@/lib/icons/remix-shim";
import { SettingsDrawer, DrawerCheckRow } from "@/components/ui/settings-drawer";
import { ALL_KEYS, MANDATORY, OPTIONAL, normalize } from "./columns";

/* ------------------------------------------------------------------ */
/* Shared column-visibility state — so the Columns button (in the page  */
/* header) and the table (below the filters) stay in sync.              */
/* ------------------------------------------------------------------ */

export interface ColumnsCtx {
  visible: Set<string>;
  toggle: (key: string) => void;
  reset: () => void;
}
export const Ctx = createContext<ColumnsCtx | null>(null);

export function useColumns(): ColumnsCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("ContactsColumns components must be inside <ContactsColumnsProvider>");
  return c;
}

export function ContactsColumnsProvider({
  initialColumns,
  children,
}: {
  initialColumns?: string[];
  children: ReactNode;
}) {
  const [visible, setVisible] = useState<Set<string>>(() => normalize(initialColumns));

  const persist = useCallback((next: Set<string>) => {
    const ordered = ALL_KEYS.filter((k) => next.has(k)); // save in display order
    fetch("/api/settings/preferences", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ contactColumns: ordered }),
    })
      .then((r) => {
        if (!r.ok) throw new Error();
      })
      .catch(() => toast.error("Couldn't save your column choice"));
  }, []);

  const toggle = useCallback(
    (key: string) => {
      if (MANDATORY.has(key)) return; // mandatory columns can't be toggled off
      setVisible((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        persist(next);
        return next;
      });
    },
    [persist],
  );

  const reset = useCallback(() => {
    const next = new Set(ALL_KEYS);
    setVisible(next);
    persist(next);
  }, [persist]);

  const value = useMemo(() => ({ visible, toggle, reset }), [visible, toggle, reset]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The page-settings trigger — a right-hand slide-over with the column picker.
 * Place anywhere inside the provider (it lives in the page header, directly
 * under the app top bar). */
export function ColumnsButton() {
  const { visible, toggle, reset } = useColumns();
  const [open, setOpen] = useState(false);

  const shownCount = OPTIONAL.filter((c) => visible.has(c.key)).length;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-lg border bg-background px-2.5 py-1.5 text-sm font-medium hover:bg-muted"
      >
        <RiListCheck2 className="size-4 text-muted-foreground" />
        Columns
        <span className="text-xs text-muted-foreground">
          {shownCount}/{OPTIONAL.length}
        </span>
      </button>
      <SettingsDrawer open={open} onClose={() => setOpen(false)} title="Columns">
        <div className="flex items-center justify-between px-2 py-1">
          <span className="text-xs font-medium text-muted-foreground">Show columns</span>
          <button type="button" onClick={reset} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <RiRefreshLine className="size-3.5" /> Reset
          </button>
        </div>
        <div className="my-1 h-px bg-border" />
        {OPTIONAL.map((c) => (
          <DrawerCheckRow key={c.key} label={c.label} checked={visible.has(c.key)} onToggle={() => toggle(c.key)} />
        ))}
      </SettingsDrawer>
    </>
  );
}
