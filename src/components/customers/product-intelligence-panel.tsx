import Link from "next/link";
import { RiArrowRightLine, RiLoopLeftLine, RiPauseCircleLine, RiSparkling2Line } from "@/lib/icons/remix-shim";
import { formatCurrency, formatRelative } from "@/lib/format";
import type { ProfileProduct, CrossSellItem } from "@/lib/crm/customer-profile";

function MiniList({
  title,
  icon: Icon,
  fg,
  hint,
  items,
}: {
  title: string;
  icon: typeof RiSparkling2Line;
  fg: string;
  hint: string;
  items: { id: number; name: string | null; note?: string }[];
}) {
  if (!items.length) return null;
  return (
    <div>
      <div className={`mb-1 flex items-center gap-1 text-xs font-medium ${fg}`}>
        <Icon className="size-3.5" /> {title}
      </div>
      <ul className="space-y-0.5 text-sm">
        {items.map((it) => (
          <li key={it.id} className="flex items-center justify-between gap-2">
            <Link href={`/products/${it.id}`} className="truncate hover:underline">
              {it.name ?? `#${it.id}`}
            </Link>
            {it.note ? <span className="shrink-0 text-xs text-muted-foreground">{it.note}</span> : null}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>
    </div>
  );
}

/** Product intelligence (§5): stopped-buying, bought-once-never-reordered, and
 * actionable cross-sell — each rec shows the product they already buy that
 * drives it (anchor), the attach rate / lift, and the upsell price. */
export function ProductIntelligencePanel({
  products,
  crossSell,
  currency,
}: {
  products: ProfileProduct[];
  crossSell: CrossSellItem[];
  currency: string;
}) {
  // Server component — rendered once per request, so a per-render "now" is
  // stable and exactly what the relative-day math needs.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const overdueDays = (p: ProfileProduct): number | null => {
    if (!p.predictedNextAt) return null;
    const d = Math.floor((now - new Date(p.predictedNextAt).getTime()) / 86_400_000);
    return d > 0 ? d : null;
  };

  const stoppedAll = products.filter((p) => p.dueStatus === "overdue" && (p.intervalsCount ?? 0) >= 2);
  const onceAll = products.filter((p) => p.timesPurchased === 1);
  const stopped = stoppedAll.slice(0, 6).map((p) => {
    const od = overdueDays(p);
    return { id: p.productId, name: p.productName, note: od ? `${od}d overdue` : "was regular" };
  });
  const boughtOnce = onceAll.slice(0, 6).map((p) => ({
    id: p.productId,
    name: p.productName,
    note: p.lastPurchasedAt ? formatRelative(p.lastPurchasedAt) : undefined,
  }));
  const more = (shown: number, total: number) => (total > shown ? ` · ${shown} of ${total}` : "");

  if (!stopped.length && !boughtOnce.length && !crossSell.length) {
    return <p className="text-sm text-muted-foreground">Not enough history for product signals yet.</p>;
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {/* retention signals */}
      <div className="space-y-4">
        <MiniList
          title={`Stopped buying${more(stopped.length, stoppedAll.length)}`}
          icon={RiPauseCircleLine}
          fg="text-rose-600"
          hint="Was a regular line, now overdue — worth a win-back nudge."
          items={stopped}
        />
        <MiniList
          title={`Bought once${more(boughtOnce.length, onceAll.length)}`}
          icon={RiLoopLeftLine}
          fg="text-amber-600"
          hint="Tried once, never reordered — a follow-up could convert."
          items={boughtOnce}
        />
        {!stopped.length && !boughtOnce.length ? (
          <p className="text-sm text-muted-foreground">No retention flags — reorders are on track.</p>
        ) : null}
      </div>

      {/* cross-sell */}
      <div>
        <div className="mb-1 flex items-center gap-1 text-xs font-medium text-violet-600">
          <RiSparkling2Line className="size-3.5" /> Cross-sell opportunities
        </div>
        {crossSell.length === 0 ? (
          <p className="text-sm text-muted-foreground">No cross-sell signal from their buying pattern yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {crossSell.map((c) => (
              <li key={c.productId} className="rounded-md border bg-muted/30 px-2.5 py-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Link href={`/products/${c.productId}`} className="truncate text-sm font-medium hover:underline">
                    {c.name ?? `#${c.productId}`}
                  </Link>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {c.price ? <span className="text-xs tabular-nums text-muted-foreground">{formatCurrency(c.price, currency)}</span> : null}
                    {c.confidence != null ? (
                      <span
                        title={c.lift != null ? `${Number(c.lift).toFixed(1)}× more likely than chance` : "Bought together"}
                        className="rounded bg-violet-100 px-1.5 py-0.5 text-[11px] font-medium text-violet-700 dark:bg-violet-950/60 dark:text-violet-300"
                      >
                        {(Number(c.confidence) * 100).toFixed(0)}% attach
                      </span>
                    ) : null}
                  </div>
                </div>
                {c.anchorName ? (
                  <div className="mt-0.5 flex items-center gap-1 truncate text-xs text-muted-foreground">
                    <RiArrowRightLine className="size-3 shrink-0" /> with{" "}
                    <Link href={`/products/${c.anchorId}`} className="truncate font-medium hover:underline">
                      {c.anchorName}
                    </Link>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
