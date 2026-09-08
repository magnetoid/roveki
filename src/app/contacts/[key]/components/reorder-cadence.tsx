import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { SuggestedReorder } from "@/components/customers/suggested-reorder";
import { formatDays, formatNumber, formatRelative } from "@/lib/format";
import { REORDER_LABELS, reorderBadgeClass } from "@/lib/ui/labels";
import type { ProfileProduct } from "@/lib/crm/customer-profile";

export function ReorderCadence({
  cadence,
  cadenceSuggestions,
}: {
  cadence: ProfileProduct[];
  cadenceSuggestions: Map<number, { readonly text: string; readonly link: string | null }>;
}) {
  return (
    <Card className="mt-4">
      <CardHeader>
        <CardTitle className="text-base">Reorder cadence by product</CardTitle>
      </CardHeader>
      <CardContent>
        {cadence.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Not enough repeat purchases yet to establish per-product cadence (needs a product bought 2+ times).
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {cadence.map((p) => (
              <div key={p.productId} className="rounded-lg border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{p.productName ?? `#${p.productId}`}</div>
                    {p.brand ? <div className="text-xs text-muted-foreground">{p.brand}</div> : null}
                  </div>
                  {p.dueStatus && p.dueStatus !== "unknown" ? (
                    <Badge className={reorderBadgeClass(p.dueStatus)}>
                      {REORDER_LABELS[p.dueStatus] ?? p.dueStatus}
                    </Badge>
                  ) : null}
                </div>
                <div className="mt-2 text-xs text-muted-foreground">
                  Every <span className="font-medium text-foreground">{formatDays(p.medianIntervalDays)}</span>{" "}
                  · bought <span className="font-medium text-foreground">{formatNumber(p.timesPurchased)}×</span>
                  {p.timesPurchased && p.totalQty ? (
                    <>
                      {" "}· ~<span className="font-medium text-foreground">{Math.round((p.totalQty ?? 0) / (p.timesPurchased ?? 1))}</span>/order
                    </>
                  ) : null}
                  {p.lastQty != null ? (
                    <> · last qty <span className="font-medium text-foreground">{formatNumber(p.lastQty)}</span></>
                  ) : null}
                  {p.lastPurchasedAt ? <> · last {formatRelative(p.lastPurchasedAt)}</> : null}
                </div>
                {cadenceSuggestions.get(p.productId) ? (
                  <SuggestedReorder
                    text={cadenceSuggestions.get(p.productId)!.text}
                    link={cadenceSuggestions.get(p.productId)!.link}
                  />
                ) : null}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
