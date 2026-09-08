import { RiCalendarCheckLine, RiMailLine, RiPriceTag3Line, RiTeamLine } from "@/lib/icons/remix-shim";
import { formatRelative, formatDate } from "@/lib/format";
import type { OmnisendStatus } from "@/lib/omnisend/enrich";
import { ENGAGEMENT_LABELS, engagementBadgeClass, type EngagementBand } from "@/lib/crm/engagement";

const STATUS: Record<string, { label: string; cls: string }> = {
  subscribed: { label: "Subscribed", cls: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300" },
  unsubscribed: { label: "Unsubscribed", cls: "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300" },
  nonSubscribed: { label: "Not subscribed", cls: "bg-muted text-muted-foreground" },
  nonsubscribed: { label: "Not subscribed", cls: "bg-muted text-muted-foreground" },
};

/** Omnisend contact-level marketing data (§7) — subscription/consent status,
 * tags and segment membership synced from Omnisend. (Omnisend's API doesn't
 * expose per-contact page views, so site activity comes from our own tracking.) */
export function OmnisendPanel({ omnisend, band }: { omnisend: OmnisendStatus | null; band?: EngagementBand | null }) {
  if (!omnisend) {
    return <p className="text-sm text-muted-foreground">Not matched in Omnisend yet — run an Omnisend sync to enrich this contact.</p>;
  }
  const st = STATUS[omnisend.status ?? ""] ?? { label: omnisend.status ?? "Unknown", cls: "bg-muted text-muted-foreground" };
  const tags = omnisend.tags ?? [];

  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${st.cls}`}>{st.label}</span>
        {band ? (
          <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${engagementBadgeClass(band)}`}>
            {ENGAGEMENT_LABELS[band]}
          </span>
        ) : null}
        {omnisend.emailStatus && omnisend.emailStatus !== omnisend.status ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <RiMailLine className="size-3" /> {omnisend.emailStatus}
          </span>
        ) : null}
        {omnisend.consentAt ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <RiCalendarCheckLine className="size-3" /> consent {formatDate(omnisend.consentAt)}
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1">
          <RiTeamLine className="size-3.5" /> {omnisend.segmentsCount ?? 0} segment{omnisend.segmentsCount === 1 ? "" : "s"}
        </span>
        {omnisend.syncedAt ? <span>Synced {formatRelative(omnisend.syncedAt)}</span> : null}
      </div>

      {tags.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <RiPriceTag3Line className="size-3.5 shrink-0 text-muted-foreground" />
          {tags.slice(0, 12).map((t) => (
            <span key={t} className="rounded bg-muted px-1.5 py-0.5 text-xs">
              {t}
            </span>
          ))}
          {tags.length > 12 ? <span className="text-xs text-muted-foreground">+{tags.length - 12} more</span> : null}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No Omnisend tags.</p>
      )}
    </div>
  );
}
