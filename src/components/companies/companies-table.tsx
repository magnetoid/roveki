"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { RiBuilding2Line, RiListCheck2, RiRefreshLine } from "@/lib/icons/remix-shim";
import { SettingsDrawer, DrawerCheckRow } from "@/components/ui/settings-drawer";
import { COMPANY_COLUMN_KEYS } from "@/lib/crm/preferences-constants";
import { formatCurrency, formatRelative } from "@/lib/format";
import type { CompanyRow } from "@/lib/crm/companies";

const LABELS: Record<(typeof COMPANY_COLUMN_KEYS)[number], string> = {
  company: "Company",
  contacts: "Contacts",
  orders: "Orders",
  spent: "Total spend",
  lastOrder: "Last order",
};

const OPTIONAL = COMPANY_COLUMN_KEYS.filter((k) => k !== "company");

function normalize(initial?: string[]): Set<string> {
  const valid = initial?.filter((k) => (COMPANY_COLUMN_KEYS as readonly string[]).includes(k));
  return new Set(valid?.length ? ["company", ...valid] : COMPANY_COLUMN_KEYS);
}

/* Shared column-visibility state, mirroring the contacts-table pattern: the
 * settings button (page header) and the table (below the filters) stay in
 * sync through this provider — a render prop would be a function passed from
 * a server component, which RSC forbids. */
interface ColumnsCtx {
  visible: Set<string>;
  toggle: (key: string) => void;
  reset: () => void;
}
const Ctx = createContext<ColumnsCtx | null>(null);

function useColumns(): ColumnsCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("Companies column components must be inside <CompaniesColumnsProvider>");
  return c;
}

export function CompaniesColumnsProvider({
  initialColumns,
  children,
}: {
  initialColumns?: string[];
  children: ReactNode;
}) {
  const [visible, setVisible] = useState<Set<string>>(() => normalize(initialColumns));

  const persist = useCallback((next: Set<string>) => {
    const ordered = COMPANY_COLUMN_KEYS.filter((k) => next.has(k));
    fetch("/api/settings/preferences", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ companyColumns: ordered }),
    })
      .then((r) => {
        if (!r.ok) throw new Error();
      })
      .catch(() => toast.error("Couldn't save your column choice"));
  }, []);

  const toggle = useCallback(
    (key: string) => {
      if (key === "company") return;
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
    const next = new Set<string>(COMPANY_COLUMN_KEYS);
    setVisible(next);
    persist(next);
  }, [persist]);

  const value = useMemo(() => ({ visible, toggle, reset }), [visible, toggle, reset]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The page-settings trigger — right-hand slide-over with the column picker. */
export function CompaniesSettingsButton() {
  const { visible, toggle, reset } = useColumns();
  const [open, setOpen] = useState(false);
  const shownCount = OPTIONAL.filter((k) => visible.has(k)).length;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1.5 text-sm font-medium hover:bg-muted"
      >
        <RiListCheck2 className="size-4 text-muted-foreground" />
        Page settings
        <span className="text-xs text-muted-foreground">
          {shownCount}/{OPTIONAL.length}
        </span>
      </button>
      <SettingsDrawer open={open} onClose={() => setOpen(false)} title="Page settings">
        <div className="flex items-center justify-between px-2 py-1">
          <span className="text-xs font-medium text-muted-foreground">Show columns</span>
          <button type="button" onClick={reset} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <RiRefreshLine className="size-3.5" /> Reset
          </button>
        </div>
        <div className="my-1 h-px bg-border" />
        {OPTIONAL.map((k) => (
          <DrawerCheckRow key={k} label={LABELS[k]} checked={visible.has(k)} onToggle={() => toggle(k)} />
        ))}
      </SettingsDrawer>
    </>
  );
}

/** Companies list honouring the user's column choice. */
export function CompaniesTable({ rows, currency }: { rows: CompanyRow[]; currency: string }) {
  const { visible } = useColumns();
  const on = (k: string) => visible.has(k);

  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full text-sm">
        <thead className="border-b bg-muted/30 text-left text-xs text-muted-foreground">
          <tr>
            <th className="px-4 py-2 font-medium">Company</th>
            {on("contacts") ? <th className="px-4 py-2 text-right font-medium">Contacts</th> : null}
            {on("orders") ? <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Orders</th> : null}
            {on("spent") ? <th className="px-4 py-2 text-right font-medium">Total spend</th> : null}
            {on("lastOrder") ? <th className="hidden px-4 py-2 text-right font-medium md:table-cell">Last order</th> : null}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((c) => (
            <tr key={c.name} className="transition-colors hover:bg-muted/40">
              <td className="px-4 py-2.5">
                <Link href={`/companies/${encodeURIComponent(c.name)}`} className="flex items-center gap-2 hover:underline">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                    <RiBuilding2Line className="size-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{c.name}</span>
                    {c.city || c.country ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        {[c.city, c.country].filter(Boolean).join(", ")}
                      </span>
                    ) : null}
                  </span>
                </Link>
              </td>
              {on("contacts") ? <td className="px-4 py-2.5 text-right tabular-nums">{c.contacts}</td> : null}
              {on("orders") ? (
                <td className="hidden px-4 py-2.5 text-right tabular-nums sm:table-cell">{c.orders}</td>
              ) : null}
              {on("spent") ? (
                <td className="px-4 py-2.5 text-right font-medium tabular-nums">
                  {formatCurrency(c.totalSpent, currency)}
                </td>
              ) : null}
              {on("lastOrder") ? (
                <td className="hidden px-4 py-2.5 text-right text-xs text-muted-foreground md:table-cell">
                  {c.lastOrderAt ? formatRelative(c.lastOrderAt) : "—"}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
