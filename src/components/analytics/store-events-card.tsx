import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatCard } from "@/components/tremor/stat";
import { formatNumber } from "@/lib/format";
import { STORE_EVENT_LABELS } from "@/lib/woo/store-event-labels";

/**
 * What your shop reported, counted.
 *
 * Deliberately COUNTS OF EVENTS, never money. Revenue lives in the profitability
 * strip above and comes from woo_orders; this reads store_events, whose `meta`
 * is display-only (ADR 0007). Two figures on one screen that look like they
 * should tie out but don't is the confusion this app already fights with VAT —
 * so this card doesn't offer any.
 *
 * The value is in the ratios: refunds and cancellations against orders placed
 * are a quality signal that no revenue total shows you.
 */
const SHOWN = ["order.created", "order.paid", "order.completed", "order.cancelled", "order.refunded", "customer.created"] as const;

export function StoreEventsCard({ counts, days }: { counts: { event: string; count: number }[]; days: number }) {
  const by = new Map(counts.map((c) => [c.event, c.count]));
  const placed = by.get("order.created") ?? 0;
  const total = counts.reduce((n, c) => n + c.count, 0);

  const pct = (n: number) => (placed > 0 ? `${Math.round((n / placed) * 100)}% of orders placed` : undefined);

  return (
    <Card className="animate-rise">
      <CardHeader>
        <CardTitle className="text-base">Store activity · last {days} days</CardTitle>
        <CardDescription>
          What your shop reported, as it happened — counts, not money. <strong>How to use:</strong> watch refunds and
          cancellations as a share of orders placed; a rise there shows up here before it shows up in revenue.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {total === 0 ? (
          // Honest empty state: this is almost always "the plugin hasn't sent
          // anything yet", not "nothing happened". Saying so beats showing six
          // zeros that read as a quiet month.
          <p className="text-sm text-muted-foreground">
            Nothing recorded yet. Your shop reports activity through the store plugin — check it&apos;s installed and up to
            date under Settings → Connectors. Only activity from now on is recorded; this can&apos;t be filled in
            retrospectively.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
            {SHOWN.map((e) => {
              const n = by.get(e) ?? 0;
              const showShare = e !== "order.created" && e !== "customer.created";
              return (
                <StatCard
                  key={e}
                  label={STORE_EVENT_LABELS[e] ?? e}
                  value={formatNumber(n)}
                  sub={showShare ? pct(n) : undefined}
                />
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
