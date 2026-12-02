"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Building2Icon, ListChecksIcon, RefreshCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SettingsDrawer, DrawerCheckRow } from "@/components/ui/settings-drawer";
import { useStoreOn } from "@/components/plugins-provider";
import { STORE_COMPANY_COLUMNS } from "@/lib/store/visibility";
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
  const storeOn = useStoreOn();
  const [open, setOpen] = useState(false);
  const optional = OPTIONAL.filter((k) => storeOn || !STORE_COMPANY_COLUMNS.has(k));
  const shownCount = optional.filter((k) => visible.has(k)).length;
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
        Page settings
        <span className="text-xs text-muted-foreground">
          {shownCount}/{optional.length}
        </span>
      </Button>
      <SettingsDrawer open={open} onClose={() => setOpen(false)} title="Page settings">
        <div className="flex items-center justify-between px-2 py-1">
          <span className="text-xs font-medium text-muted-foreground">Show columns</span>
          <Button type="button" variant="ghost" size="xs" onClick={reset} className="text-muted-foreground">
            <RefreshCwIcon className="size-3.5" /> Reset
          </Button>
        </div>
        <div className="my-1 h-px bg-border" />
        {optional.map((k) => (
          <DrawerCheckRow key={k} label={LABELS[k]} checked={visible.has(k)} onToggle={() => toggle(k)} />
        ))}
      </SettingsDrawer>
    </>
  );
}

/** Companies list honouring the user's column choice. */
export function CompaniesTable({ rows, currency }: { rows: CompanyRow[]; currency: string }) {
  const { visible } = useColumns();
  const storeOn = useStoreOn();
  // Hidden, not unsaved: the stored choice comes back when the store is on again.
  const on = (k: string) => visible.has(k) && (storeOn || !STORE_COMPANY_COLUMNS.has(k));

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="px-4">Company</TableHead>
            {on("contacts") ? <TableHead className="px-4 text-right">Contacts</TableHead> : null}
            {on("orders") ? <TableHead className="hidden px-4 text-right sm:table-cell">Orders</TableHead> : null}
            {on("spent") ? <TableHead className="px-4 text-right">Total spend</TableHead> : null}
            {on("lastOrder") ? <TableHead className="hidden px-4 text-right md:table-cell">Last order</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((c) => (
            <TableRow key={c.name}>
              <TableCell className="px-4">
                <Link href={`/companies/${encodeURIComponent(c.name)}`} className="flex items-center gap-2 hover:underline">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                    <Building2Icon className="size-4" />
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
              </TableCell>
              {on("contacts") ? <TableCell className="px-4 text-right tabular-nums">{c.contacts}</TableCell> : null}
              {on("orders") ? (
                <TableCell className="hidden px-4 text-right tabular-nums sm:table-cell">{c.orders}</TableCell>
              ) : null}
              {on("spent") ? (
                <TableCell className="px-4 text-right font-medium tabular-nums">
                  {formatCurrency(c.totalSpent, currency)}
                </TableCell>
              ) : null}
              {on("lastOrder") ? (
                <TableCell className="hidden px-4 text-right text-xs text-muted-foreground md:table-cell">
                  {c.lastOrderAt ? formatRelative(c.lastOrderAt) : "—"}
                </TableCell>
              ) : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
