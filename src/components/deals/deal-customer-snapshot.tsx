import Link from "next/link";
import { RiExternalLinkLine, RiBuilding2Line } from "@/lib/icons/remix-shim";
import { formatCurrency, formatNumber, formatRelative } from "@/lib/format";
import type { ConversationContext } from "@/lib/messaging/inbox";

/** Compact snapshot of the deal's linked customer — spend, health, orders,
 * reorder timing and tags — so a rep can qualify the deal without leaving the
 * page. Reuses getConversationContext (a light customer-context query). */
export function DealCustomerSnapshot({ ctx, currency }: { ctx: ConversationContext; currency: string }) {
  const key = encodeURIComponent(ctx.customerKey);
  return (
    <div className="mb-4 rounded-xl border bg-card p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Linked customer</div>
          <div className="flex flex-wrap items-center gap-x-2">
            <Link href={`/contacts/${key}`} className="font-semibold hover:underline">
              {ctx.name}
            </Link>
            {ctx.company ? (
              <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                <RiBuilding2Line className="size-3.5" /> {ctx.company}
              </span>
            ) : null}
          </div>
        </div>
        <Link href={`/contacts/${key}`} className="inline-flex shrink-0 items-center gap-1 text-sm text-primary hover:underline">
          Open 360 <RiExternalLinkLine className="size-3.5" />
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Mini label="Spend (ex-VAT)" value={formatCurrency(ctx.totalSpent ?? 0, currency, 0)} />
        <Mini label="Paid orders" value={ctx.paidOrders != null ? formatNumber(ctx.paidOrders) : "—"} />
        <Mini label="Health" value={ctx.healthStatus ?? (ctx.healthScore != null ? String(ctx.healthScore) : "—")} />
        <Mini label="Last order" value={ctx.lastOrderAt ? formatRelative(ctx.lastOrderAt) : "—"} />
        <Mini label="Lifecycle" value={ctx.lifecycleStage ?? "—"} />
        <Mini label="Reorder" value={ctx.reorderStatus ?? "—"} />
        <Mini label="Open deals" value={String(ctx.openDeals)} />
        <Mini label="Open tasks" value={String(ctx.openTasks)} />
      </div>

      {ctx.tags.length ? (
        <div className="mt-3 flex flex-wrap gap-1">
          {ctx.tags.map((t) => (
            <span key={t} className="rounded-full border px-1.5 py-0.5 text-[11px]">
              {t}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border p-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="truncate text-sm font-semibold">{value}</div>
    </div>
  );
}
