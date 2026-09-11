"use client";

import Link from "next/link";
import { RiErrorWarningLine, RiArrowRightLine } from "@/lib/icons/remix-shim";
import { RailCard } from "@/components/briefing/notices";
import { FactRows, type FactRow } from "@/components/briefing/rows";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ConversationContext } from "@/lib/messaging/inbox";

/**
 * The four standing facts a rep needs WHILE composing, and nothing else.
 *
 * This card used to be the Customer 360 in miniature — lifecycle, health score,
 * last order, open deals, phone, city, every tag — stacked beside a composer in
 * a 320px rail where none of it could be read without scrolling past the draft.
 * All of that still exists; it moved behind "Open 360 →", which is one click and
 * a page that has room for it. What stayed is what changes a reply: what they
 * are worth, what they usually buy, what we owe them, and whether a quote is
 * already out.
 *
 * The one thing that is NOT a fact about the account and stayed anyway is the
 * "Do not contact" banner. This is the one screen whose entire job is composing,
 * so it is the one screen where losing that flag has a consequence.
 */
export function ContextRail({
  context,
  currency,
  canSeeDrafts,
}: {
  context: ConversationContext;
  /** The store's own currency — this card hardcoded GBP before, which was simply
   *  wrong for a store selling in anything else. */
  currency: string;
  /** ROLE_SETS.commerceSalesUp. The drafts board redirects everyone else, so
   *  offering the row would advertise a page the reader can't open. */
  canSeeDrafts: boolean;
}) {
  const doNotContact = context.tags.some((t) => /do not contact/i.test(t));
  const overdue = context.overdueTasks;
  const open = context.openTasks;

  const rows: FactRow[] = [
    {
      // Ex-VAT is stated because it has to be: customer spend in this codebase is
      // net, the Briefing's revenue is gross, and an unqualified "Lifetime" in the
      // same design language as the home page is a silent basis mismatch.
      label: "Lifetime (ex-VAT)",
      value: <span className="font-black">{formatCurrency(context.totalSpent, currency, 0)}</span>,
    },
    {
      label: "Usual basket",
      value: context.aov == null ? "—" : formatCurrency(context.aov, currency, 0),
      hint: "Average paid order value.",
    },
    {
      label: "Open tasks",
      value: overdue > 0 ? `${overdue} overdue` : open > 0 ? `${open} open` : "none",
      tone: overdue > 0 ? "risk" : undefined,
    },
    ...(canSeeDrafts
      ? [
          {
            label: "Draft order",
            // Ids are bare serials and the drafts board refers to them that way;
            // inventing a "#D-" prefix here would create a second, non-canonical
            // way to name the same quote.
            value: context.draftOrder ? `#${context.draftOrder.id} · ${context.draftOrder.status}` : "—",
            href: context.draftOrder ? `/orders/drafts/${context.draftOrder.id}` : undefined,
          } satisfies FactRow,
        ]
      : []),
  ];

  return (
    <RailCard eyebrow="Context">
      {doNotContact ? (
        <div
          className={cn(
            "mb-3 flex items-center gap-1.5 rounded-[7px] border border-rose-500/30 bg-rose-500/10 px-2 py-1.5",
            "text-[11.5px] font-bold text-delta-down",
          )}
        >
          <RiErrorWarningLine className="size-3.5 shrink-0" /> Do not contact — this account opted out
        </div>
      ) : null}

      <FactRows rows={rows} />

      <Link
        href={`/contacts/${encodeURIComponent(context.customerKey)}`}
        className="mt-3 inline-flex items-center gap-1 text-[12px] font-bold text-foreground hover:underline"
      >
        Open 360 <RiArrowRightLine className="size-3.5" />
      </Link>
    </RailCard>
  );
}
