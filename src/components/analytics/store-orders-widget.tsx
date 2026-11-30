"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRightIcon, ShoppingBagIcon } from "lucide-react";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency, formatDate, formatNumber } from "@/lib/format";
import { orderStatusBadgeClass, orderStatusLabel, orderStatusRank } from "@/lib/crm/constants";
import { cn } from "@/lib/utils";

interface Breakdown {
  status: string;
  count: number;
  total: number;
}
interface OrderRow {
  id: number;
  number: string | null;
  status: string | null;
  dateCreated: string | null;
  total: string | null;
  customerKey: string | null;
  customerName: string | null;
}

const PRESETS = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "month", label: "This month" },
  { value: "year", label: "This year" },
  { value: "all", label: "All time" },
] as const;

const isoLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function rangeFor(preset: string): { from?: string; to?: string } {
  const now = new Date();
  const to = isoLocal(now);
  if (preset === "all") return {};
  if (preset === "month") return { from: isoLocal(new Date(now.getFullYear(), now.getMonth(), 1)), to };
  if (preset === "year") return { from: isoLocal(new Date(now.getFullYear(), 0, 1)), to };
  const days = Number(preset) || 30;
  const start = new Date(now);
  // Inclusive of today: "Last 7 days" = today + the 6 prior days. The server
  // window is inclusive on both ends, so subtract days-1 (not days) — otherwise
  // the range spans N+1 calendar days.
  start.setDate(start.getDate() - (days - 1));
  return { from: isoLocal(start), to };
}

/**
 * Store Pulse orders widget: recent orders with per-status on/off chips and its
 * own date window, independent of the page's Period picker. The chips are driven
 * by a full-window status breakdown (counts + revenue) so turning one off just
 * excludes it from the totals and the list — the chip stays put.
 */
export function StoreOrdersWidget({ currency: initialCurrency }: { currency: string }) {
  const [preset, setPreset] = useState("30");
  const [disabled, setDisabled] = useState<Set<string>>(() => new Set());
  const [breakdown, setBreakdown] = useState<Breakdown[]>([]);
  const [rows, setRows] = useState<OrderRow[]>([]);
  const [currency, setCurrency] = useState(initialCurrency);
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const excludeKey = useMemo(() => [...disabled].sort().join(","), [disabled]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(false);
    const r = rangeFor(preset);
    setRange(r);
    const p = new URLSearchParams();
    if (r.from) p.set("from", r.from);
    if (r.to) p.set("to", r.to);
    if (excludeKey) p.set("exclude", excludeKey);
    try {
      const res = await fetch(`/api/pulse/orders?${p.toString()}`);
      if (!res.ok) throw new Error("failed");
      const j = (await res.json()) as { breakdown: Breakdown[]; rows: OrderRow[]; currency: string };
      setBreakdown(j.breakdown ?? []);
      setRows(j.rows ?? []);
      if (j.currency) setCurrency(j.currency);
    } catch {
      setError(true);
      setBreakdown([]);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [preset, excludeKey]);

  // Deferred call avoids a synchronous setState inside the effect body.
  useEffect(() => {
    const t = setTimeout(fetchData, 0);
    return () => clearTimeout(t);
  }, [fetchData]);

  const statuses = useMemo(
    () => breakdown.map((b) => b.status).sort((a, b) => orderStatusRank(a) - orderStatusRank(b)),
    [breakdown],
  );
  const byStatus = useMemo(() => new Map(breakdown.map((b) => [b.status, b])), [breakdown]);
  const enabled = useMemo(() => statuses.filter((s) => !disabled.has(s)), [statuses, disabled]);

  const totals = useMemo(() => {
    let count = 0;
    let revenue = 0;
    for (const s of enabled) {
      const b = byStatus.get(s);
      if (b) {
        count += b.count;
        revenue += b.total;
      }
    }
    return { count, revenue };
  }, [enabled, byStatus]);

  function toggle(status: string) {
    setDisabled((prev) => {
      const next = new Set(prev);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });
  }

  // "View all" carries the same window; a single enabled status also carries the filter.
  const allHref = useMemo(() => {
    const p = new URLSearchParams();
    if (range.from) p.set("from", range.from);
    if (range.to) p.set("to", range.to);
    if (enabled.length === 1) p.set("status", enabled[0]);
    const qs = p.toString();
    return qs ? `/orders?${qs}` : "/orders";
  }, [range, enabled]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <ShoppingBagIcon className="size-4 text-muted-foreground" /> Orders
        </CardTitle>
        <NativeSelect
          size="sm"
          value={preset}
          onChange={(e) => setPreset(e.target.value)}
          aria-label="Orders period"
        >
          {PRESETS.map((p) => (
            <NativeSelectOption key={p.value} value={p.value}>
              {p.label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Status toggles */}
        {statuses.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {statuses.map((s) => {
              const b = byStatus.get(s);
              const off = disabled.has(s);
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => toggle(s)}
                  aria-pressed={!off}
                  title={off ? "Show in totals" : "Hide from totals"}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium capitalize transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    off
                      ? "border-dashed text-muted-foreground/60 line-through"
                      : orderStatusBadgeClass(s) || "border-border",
                  )}
                >
                  {orderStatusLabel(s)}
                  <span className="tabular-nums opacity-70">{formatNumber(b?.count ?? 0)}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Enabled totals */}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl border p-3">
            <div className="text-xs text-muted-foreground">Orders</div>
            <div className="text-2xl leading-none font-semibold tracking-tight tabular-nums">{formatNumber(totals.count)}</div>
          </div>
          <div className="rounded-xl border p-3">
            <div className="text-xs text-muted-foreground">Revenue</div>
            <div className="text-2xl leading-none font-semibold tracking-tight tabular-nums">{formatCurrency(totals.revenue, currency, 0)}</div>
          </div>
        </div>

        {/* Recent matching orders */}
        {error ? (
          <p className="text-sm text-muted-foreground">Couldn&apos;t load orders. Try again.</p>
        ) : loading && rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Loading orders…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No orders match the selected statuses in this period.</p>
        ) : (
          <ul className="divide-y divide-border/60">
            {rows.map((o) => (
              <li key={o.id} className="flex items-center gap-3 py-2 text-sm">
                <Link
                  href={`/orders/${o.id}`}
                  className="w-16 shrink-0 font-medium tabular-nums text-primary hover:underline"
                >
                  #{o.number ?? o.id}
                </Link>
                <span className="min-w-0 flex-1 truncate">{o.customerName ?? o.customerKey ?? "—"}</span>
                <span
                  className={cn(
                    "hidden shrink-0 rounded border px-1.5 py-0.5 text-xs capitalize sm:inline-block",
                    orderStatusBadgeClass(o.status) || "border-border text-muted-foreground",
                  )}
                >
                  {orderStatusLabel(o.status)}
                </span>
                <span className="hidden w-24 shrink-0 text-right text-xs text-muted-foreground md:inline-block">
                  {formatDate(o.dateCreated)}
                </span>
                <span className="w-20 shrink-0 text-right font-medium tabular-nums">
                  {formatCurrency(Number(o.total) || 0, currency)}
                </span>
              </li>
            ))}
          </ul>
        )}

        <div className="flex justify-end">
          <Link href={allHref} className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
            View all orders <ArrowRightIcon className="size-4" />
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
