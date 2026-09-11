/**
 * The recipient log on a campaign report — who it went to and what happened.
 *
 * Server component, and deliberately so: the filters are `<Link>`s that change
 * the URL, so a filtered view is shareable and the 50-row page is fetched by
 * the server rather than shipped to the browser. Making this a client component
 * would push a 50-row payload plus filter state across the boundary to
 * reproduce what a query string already does.
 *
 * Engagement and "Detail" used to be two columns, which meant every row had one
 * of them empty: a failed row has no opens, an opened row has no error. They
 * are one column now — whatever this row's outcome has to say — and the header
 * names which kind it is showing.
 */
import Link from "next/link";
import { Chip, ChipRow, type ChipGroup, type ChipLink } from "@/components/briefing/chips";
import { TONE_TEXT, type Tone } from "@/components/briefing/tone";
import { SKIP_REASON_LABEL, type CampaignSendStatus } from "@/lib/campaigns/types";
import type { CampaignSend } from "@/db/schema";
import { formatNumber, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

export type RecipientRow = CampaignSend & { customerName: string | null };

/** `held` is an A/B state, not a failure — it reads as "waiting", which is what
 *  `info` means in the tone vocabulary. There is no violet in it and adding one
 *  would give the reader a sixth colour to learn. */
const STATUS_TONE: Record<CampaignSendStatus, Tone> = {
  sent: "ok",
  failed: "risk",
  skipped: "neutral",
  held: "info",
  pending: "neutral",
  sending: "info",
};

const STATUS_LABEL: Record<CampaignSendStatus, string> = {
  sent: "sent",
  failed: "failed",
  skipped: "skipped",
  held: "held (A/B)",
  pending: "pending",
  sending: "sending",
};

const STATUS_WHY: Record<CampaignSendStatus, string> = {
  sent: "Handed to the provider without error.",
  failed: "The provider rejected it — the reason is in the next column.",
  skipped: "Never attempted: consent, missing details, or a cancel.",
  held: "Held back until the A/B winner is decided, then sent the winner.",
  pending: "Queued — not yet attempted.",
  sending: "In flight right now.",
};

export interface RecipientCounts {
  sent: number;
  failed: number;
  skipped: number;
  pending: number;
  held: number;
}

export function RecipientsTable({
  campaignId,
  rows,
  total,
  offset,
  pageSize,
  status,
  eng,
  showEngagement,
  counts,
  buyerKeys,
  recipientCount,
  hasAb,
}: {
  campaignId: number;
  rows: RecipientRow[];
  total: number;
  offset: number;
  pageSize: number;
  status: string | undefined;
  eng: string | undefined;
  showEngagement: boolean;
  counts: RecipientCounts;
  /** Customers this campaign can claim an order from — marks "clicked · ordered". */
  buyerKeys: Set<string>;
  recipientCount: number;
  hasAb: boolean;
}) {
  const href = (patch: { status?: string; eng?: string; offset?: number }) => {
    const q = new URLSearchParams();
    const s = patch.status ?? status ?? "";
    const e = patch.eng ?? eng ?? "";
    if (s) q.set("status", s);
    if (e) q.set("eng", e);
    // Any filter change resets paging: page 4 of "All" is not page 4 of "Failed".
    if (patch.offset) q.set("offset", String(patch.offset));
    const str = q.toString();
    return `/campaigns/${campaignId}${str ? `?${str}` : ""}`;
  };

  // A chip whose count is 0 is hidden rather than shown greyed: on this screen a
  // count IS the filter's whole justification, and "Failed 0" invites a click
  // that can only ever land on an empty table. All and Sent always render —
  // between them they are the way back from any other filter.
  const statusChips: ChipLink[] = [
    { key: "", label: "All", href: href({ status: "" }), count: recipientCount > 0 ? recipientCount : null, active: !status },
    { key: "sent", label: "Sent", href: href({ status: "sent" }), count: counts.sent, active: status === "sent" },
    { key: "failed", label: "Failed", href: href({ status: "failed" }), count: counts.failed, tone: "risk" as const, active: status === "failed" },
    { key: "skipped", label: "Skipped", href: href({ status: "skipped" }), count: counts.skipped, active: status === "skipped" },
    { key: "pending", label: "Pending", href: href({ status: "pending" }), count: counts.pending, active: status === "pending" },
    ...(hasAb
      ? [{ key: "held", label: "Held (A/B)", href: href({ status: "held" }), count: counts.held, tone: "info" as const, active: status === "held" }]
      : []),
  ].filter((c) => c.key === "" || c.key === "sent" || (c.count ?? 0) > 0);

  const engChips: ChipLink[] = [
    { key: "", label: "Everyone", href: href({ eng: "" }), active: !eng },
    { key: "opened", label: "Opened", href: href({ eng: "opened" }), active: eng === "opened" },
    { key: "clicked", label: "Clicked", href: href({ eng: "clicked" }), active: eng === "clicked" },
    { key: "unopened", label: "Didn't open", href: href({ eng: "unopened" }), active: eng === "unopened" },
  ];

  const groups: ChipGroup[] = [{ chips: statusChips }, ...(showEngagement ? [{ chips: engChips }] : [])];

  return (
    <section className="border-t pt-5">
      <div className="flex flex-col gap-3">
        <h3 className="text-[14.5px] font-black text-foreground">Recipients</h3>
        <ChipRow groups={groups} />
      </div>

      {rows.length === 0 ? (
        <p className="mt-4 text-[12.5px] leading-[1.5] text-muted-foreground">
          {recipientCount === 0
            ? "The audience materializes when the campaign is scheduled or sent."
            : "No rows match this filter."}
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="text-[10.5px] font-black uppercase tracking-[0.07em] text-muted-foreground">
                <th className="border-b pb-[7px] pr-3 text-left">Contact</th>
                <th className="hidden border-b pb-[7px] pr-3 text-left sm:table-cell" style={{ width: 190 }}>
                  To
                </th>
                <th className="border-b pb-[7px] pr-3 text-left" style={{ width: 90 }}>
                  Status
                </th>
                <th className="hidden border-b pb-[7px] pr-3 text-left md:table-cell" style={{ width: 150 }}>
                  {showEngagement ? "Engagement" : "Detail"}
                </th>
                <th className="hidden border-b pb-[7px] text-right lg:table-cell" style={{ width: 110 }}>
                  When
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const st = (s.status ?? "pending") as CampaignSendStatus;
                return (
                  <tr
                    key={s.id}
                    className={cn(
                      "border-b last:border-b-0",
                      // The lightest member of the risk tint family: enough to
                      // find a failed row while scanning, not enough to make the
                      // table look broken when three of fifty failed.
                      st === "failed" && "bg-rose-500/5",
                    )}
                  >
                    <td className="max-w-[220px] py-[9px] pr-3 align-top">
                      <Link
                        href={`/contacts/${encodeURIComponent(s.customerKey)}`}
                        className="font-bold text-foreground hover:underline"
                      >
                        {s.customerName ?? s.customerKey}
                      </Link>
                      {s.variant ? (
                        <span className="ml-1.5 rounded-[4px] border px-1 text-[10px] font-bold uppercase text-muted-foreground">
                          {s.variant}
                        </span>
                      ) : null}
                    </td>
                    <td className="hidden max-w-[190px] truncate py-[9px] pr-3 align-top text-muted-foreground sm:table-cell">
                      {s.toAddr ?? "—"}
                    </td>
                    <td className="py-[9px] pr-3 align-top">
                      <Chip tone={STATUS_TONE[st]} why={STATUS_WHY[st]}>
                        {STATUS_LABEL[st]}
                      </Chip>
                    </td>
                    <td className="hidden max-w-[220px] py-[9px] pr-3 align-top md:table-cell">
                      <Outcome row={s} showEngagement={showEngagement} ordered={buyerKeys.has(s.customerKey)} />
                    </td>
                    <td className="hidden py-[9px] text-right align-top tabular-nums text-muted-foreground lg:table-cell">
                      {s.sentAt ? formatRelative(s.sentAt) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {total > pageSize ? (
            <div className="flex items-center justify-between border-t pt-2.5 text-[11.5px] text-muted-foreground">
              <span className="tabular-nums">
                {offset + 1}–{Math.min(offset + pageSize, total)} of {formatNumber(total)}
              </span>
              <span className="flex gap-3">
                {offset > 0 ? (
                  <Link className="font-bold hover:text-foreground" href={href({ offset: Math.max(offset - pageSize, 0) })}>
                    ← Newer
                  </Link>
                ) : null}
                {offset + pageSize < total ? (
                  <Link className="font-bold hover:text-foreground" href={href({ offset: offset + pageSize })}>
                    Older →
                  </Link>
                ) : null}
              </span>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

/**
 * What this row's outcome has to say, in one cell.
 *
 * The provider's error text is printed verbatim and alone. There is no attempt
 * counter anywhere in `campaign_sends` — retries belong to the provider (Resend
 * idempotency keys, Twilio `retries: 0`) — so an "· retried ×2" suffix would be
 * invented, and an invented number beside a real one poisons both.
 */
function Outcome({
  row,
  showEngagement,
  ordered,
}: {
  row: RecipientRow;
  showEngagement: boolean;
  ordered: boolean;
}) {
  if (row.status === "failed") {
    return <span className={TONE_TEXT.risk}>{row.error ?? "no reason recorded"}</span>;
  }
  if (row.skipReason) {
    return <span className="text-muted-foreground">{SKIP_REASON_LABEL[row.skipReason]}</span>;
  }
  if (!showEngagement) return <span className="text-muted-foreground">—</span>;
  if (row.unsubscribedAt) {
    return <span className={cn("font-bold", TONE_TEXT.warn)}>unsubscribed</span>;
  }
  if (row.clickedAt) {
    return (
      <span className={cn("font-bold", TONE_TEXT.ok)}>
        clicked {formatRelative(row.clickedAt)}
        {/* "ordered" is the last-touch attribution verdict, not a second event:
            this customer's order is one of the orders in the Money row. */}
        {ordered ? <span className="text-muted-foreground"> · ordered</span> : null}
      </span>
    );
  }
  if (row.openedAt) return <span className="text-muted-foreground">opened {formatRelative(row.openedAt)}</span>;
  return <span className="text-muted-foreground">—</span>;
}
