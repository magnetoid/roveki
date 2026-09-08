import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatRelative } from "@/lib/format";
import type { StoreEvent } from "@/db/schema";
import { STORE_EVENT_LABELS, storeEventTone } from "@/lib/woo/store-event-labels";

/**
 * What this customer did in the shop, as the shop reported it.
 *
 * Distinct from Activity history, which is everything the CRM knows including
 * what staff did. This is only what WooCommerce told us happened, in the order
 * it happened — so when someone asks "did they actually get refunded, and
 * when?", the answer is here rather than inferred from the current order state.
 */
export function StoreActivityCard({ events }: { events: StoreEvent[] }) {
  if (!events.length) return null;
  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="text-base">Store activity</CardTitle>
        <CardDescription>
          What your shop reported for this customer, newest first — registrations, orders and how each order moved.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="space-y-2">
          {events.map((e) => {
            const tone = storeEventTone(e.event);
            return (
              <li key={e.id} className="flex items-baseline gap-3 text-sm">
                <span
                  className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${tone}`}
                >
                  {STORE_EVENT_LABELS[e.event] ?? e.event}
                </span>
                <span className="text-muted-foreground">
                  {e.event.startsWith("order.") ? `Order #${e.entityId}` : `Account #${e.entityId}`}
                </span>
                <span className="ml-auto shrink-0 tabular-nums text-xs text-muted-foreground">
                  {e.occurredAt ? formatRelative(e.occurredAt) : "—"}
                </span>
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
