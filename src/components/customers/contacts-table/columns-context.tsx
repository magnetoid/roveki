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
import { ListChecksIcon, RefreshCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingsDrawer, DrawerCheckRow } from "@/components/ui/settings-drawer";
import { ALL_KEYS, MANDATORY, OPTIONAL, normalize } from "./columns";
import { useStoreOn } from "@/components/plugins-provider";
import { STORE_CONTACT_COLUMNS, withoutStore } from "@/lib/store/visibility";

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
  const storeOn = useStoreOn();
  const [visible, setVisible] = useState<Set<string>>(() => normalize(initialColumns, storeOn));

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

  const storeOn = useStoreOn();
  // Store columns drop out of the picker while the store is off; the saved
  // choice itself keeps them (persist() writes the full set).
  const options = withoutStore(OPTIONAL, (c) => c.key, STORE_CONTACT_COLUMNS, storeOn);
  const shownCount = options.filter((c) => visible.has(c.key)).length;

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        aria-expanded={open}
      >
        <ListChecksIcon className="size-4 text-muted-foreground" />
        Columns
        <span className="text-xs text-muted-foreground">
          {shownCount}/{options.length}
        </span>
      </Button>
      <SettingsDrawer open={open} onClose={() => setOpen(false)} title="Columns">
        <div className="flex items-center justify-between px-2 py-1">
          <span className="text-xs font-medium text-muted-foreground">Show columns</span>
          <Button type="button" variant="ghost" size="xs" onClick={reset} className="text-muted-foreground">
            <RefreshCwIcon className="size-3.5" /> Reset
          </Button>
        </div>
        <div className="my-1 h-px bg-border" />
        {options.map((c) => (
          <DrawerCheckRow key={c.key} label={c.label} checked={visible.has(c.key)} onToggle={() => toggle(c.key)} />
        ))}
      </SettingsDrawer>
    </>
  );
}
