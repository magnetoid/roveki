"use client";

import Link from "next/link";
import { RiBuilding2Line, RiErrorWarningLine, RiInformationLine, RiPriceTag3Line } from "@/lib/icons/remix-shim";
import { Button } from "@/components/ui/button";
import { formatCurrency, formatNumber, formatRelative, initials } from "@/lib/format";
import type { ConversationContext } from "@/lib/messaging/inbox";

export function ContextRail({ context }: { context: ConversationContext }) {
  const money = (v: number | null) => (v == null ? "—" : formatCurrency(v, "GBP", 0));
  const doNotContact = context.tags.some((t) => /do not contact/i.test(t));
  return (
    <div className="space-y-4 p-4 text-sm">
      <div className="flex items-center gap-3">
        <span className="flex size-11 items-center justify-center rounded-full bg-muted text-sm font-semibold text-muted-foreground">
          {initials(context.name)}
        </span>
        <div className="min-w-0">
          <div className="truncate font-semibold">{context.name}</div>
          {context.company ? (
            <div className="flex items-center gap-1 truncate text-xs text-muted-foreground">
              <RiBuilding2Line className="size-3" /> {context.company}
            </div>
          ) : null}
        </div>
      </div>

      <div className="space-y-1 text-xs">
        {context.email ? <div className="truncate"><span className="text-muted-foreground">Email</span> · {context.email}</div> : null}
        {context.phone ? <div className="truncate"><span className="text-muted-foreground">Phone</span> · {context.phone}</div> : null}
        {context.city || context.country ? (
          <div className="truncate text-muted-foreground">{[context.city, context.country].filter(Boolean).join(", ")}</div>
        ) : null}
      </div>

      {doNotContact ? (
        <div className="flex items-center gap-1.5 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-xs text-rose-700 dark:text-rose-400">
          <RiErrorWarningLine className="size-3.5" /> Do not contact
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <Stat label="Lifecycle" value={context.lifecycleStage ?? "—"} />
        <Stat label="Health" value={context.healthStatus ?? (context.healthScore != null ? String(context.healthScore) : "—")} />
        <Stat label="Total spend" value={money(context.totalSpent)} sub="ex-VAT" />
        <Stat label="Paid orders" value={context.paidOrders != null ? formatNumber(context.paidOrders) : "—"} />
      </div>

      <div className="space-y-1 rounded-md border p-2 text-xs">
        <div className="flex justify-between"><span className="text-muted-foreground">Last order</span><span suppressHydrationWarning>{context.lastOrderAt ? formatRelative(context.lastOrderAt) : "—"}</span></div>
        <div className="flex justify-between"><span className="text-muted-foreground">Reorder</span><span>{context.reorderStatus ?? "—"}</span></div>
        <div className="flex justify-between"><span className="text-muted-foreground">Open deals</span><span>{context.openDeals}</span></div>
        <div className="flex justify-between"><span className="text-muted-foreground">Open tasks</span><span>{context.openTasks}</span></div>
      </div>

      {context.tags.length ? (
        <div>
          <div className="mb-1 flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            <RiPriceTag3Line className="size-3" /> Tags
          </div>
          <div className="flex flex-wrap gap-1">
            {context.tags.map((t) => (
              <span key={t} className="rounded-full border px-1.5 py-0.5 text-[11px]">{t}</span>
            ))}
          </div>
        </div>
      ) : null}

      <Button variant="outline" size="sm" className="w-full" render={<Link href={`/contacts/${encodeURIComponent(context.customerKey)}`} />}>
        <RiInformationLine className="size-4" /> Full profile
      </Button>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-md border p-2">
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="truncate text-sm font-semibold">{value}</div>
      {sub ? <div className="text-[10px] text-muted-foreground">{sub}</div> : null}
    </div>
  );
}
