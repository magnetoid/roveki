import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type {
  OrderAddress,
  OrderDetailView,
  OrderTimelineEntry,
  TimelineKind,
} from "@/lib/woo/order-detail";

/**
 * Presentational sections for the live-enriched order detail. All server
 * components (no interactivity) — the logic lives in the tested pure normalizer
 * (`@/lib/woo/order-detail`); these only render its view model. Nothing here
 * renders unless the page passed a non-null live view.
 */

/** Variation chips shown under a line-item name (Size: Large, Shade: Blue…). */
export function VariationChips({ variations }: { variations: { label: string; value: string }[] }) {
  if (!variations.length) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {variations.map((v, i) => (
        <span key={i} className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
          <span className="text-muted-foreground/70">{v.label}:</span> {v.value}
        </span>
      ))}
    </div>
  );
}

/** Fee rows folded into the Totals card (kept out of the DB-authoritative rows). */
export function FeeRows({ fees, currency }: { fees: OrderDetailView["fees"]; currency: string }) {
  if (!fees.length) return null;
  return (
    <>
      {fees.map((f, i) => (
        <div key={i} className="flex justify-between">
          <span className="text-muted-foreground">{f.name}</span>
          <span className="tabular-nums">{formatCurrency(f.total, currency)}</span>
        </div>
      ))}
    </>
  );
}

/** Per-refund breakdown shown beneath the DB-authoritative Refunded total. */
export function RefundBreakdown({ refunds, currency }: { refunds: OrderDetailView["refunds"]; currency: string }) {
  if (!refunds.length) return null;
  return (
    <div className="space-y-0.5 pt-1 text-xs text-muted-foreground">
      {refunds.map((r) => (
        <div key={r.id} className="flex justify-between gap-2">
          <span className="truncate">{r.reason ?? "Refund"}</span>
          <span className="whitespace-nowrap tabular-nums">−{formatCurrency(r.amount, currency)}</span>
        </div>
      ))}
    </div>
  );
}

function addressLines(a: OrderAddress): string[] {
  return [a.name, ...a.lines].filter(Boolean);
}

/** One address card (used for both Billing and Shipping). */
export function AddressCard({
  title,
  address,
  method,
}: {
  title: string;
  address: OrderAddress | null;
  method?: string | null;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">
        {address ? (
          <div className="space-y-0.5">
            {addressLines(address).map((l, i) => (
              <div key={i}>{l}</div>
            ))}
            {address.email ? <div className="pt-1">{address.email}</div> : null}
            {address.phone ? <div>{address.phone}</div> : null}
          </div>
        ) : (
          <p>No {title.toLowerCase()} address on file.</p>
        )}
        {method ? <p className="mt-2">via {method}</p> : null}
      </CardContent>
    </Card>
  );
}

/** Buyer's checkout note — only rendered when present. */
export function CustomerNoteCard({ note }: { note: string | null }) {
  if (!note) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Customer note</CardTitle>
      </CardHeader>
      <CardContent className="text-sm italic text-muted-foreground">“{note}”</CardContent>
    </Card>
  );
}

const KIND_DOT: Record<TimelineKind, string> = {
  created: "bg-blue-500",
  paid: "bg-emerald-500",
  completed: "bg-emerald-600",
  customer: "bg-violet-500",
  staff: "bg-slate-500",
  system: "bg-muted-foreground/50",
};
const KIND_LABEL: Record<TimelineKind, string> = {
  created: "Placed",
  paid: "Payment",
  completed: "Completed",
  customer: "Customer",
  staff: "Staff",
  system: "System",
};

/** Newest-first order history: lifecycle events + WooCommerce order notes. */
export function OrderTimeline({ entries }: { entries: OrderTimelineEntry[] }) {
  if (!entries.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Timeline</CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="space-y-3">
          {entries.map((e, i) => (
            <li key={i} className="flex gap-3 text-sm">
              <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", KIND_DOT[e.kind])} aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <span className="text-foreground">{e.text}</span>
                  <span className="whitespace-nowrap text-xs text-muted-foreground">
                    {e.date ? formatDateTime(e.date) : "—"}
                  </span>
                </div>
                <Badge variant="outline" className="mt-0.5 text-[10px] capitalize">
                  {KIND_LABEL[e.kind]}
                </Badge>
              </div>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
