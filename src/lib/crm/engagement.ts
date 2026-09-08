/** Engagement band (§7). PURE module — no DB, safe to import in client
 * components (mirrors templates.ts). Combines Omnisend subscription status +
 * recency with on-site tracking recency and per-channel engagement flags. */

export type EngagementBand =
  | "highly"
  | "moderately"
  | "not_engaging"
  | "unsubscribed"
  | "sms_only"
  | "whatsapp_only";

export interface EngagementInput {
  status: string | null; // Omnisend subscription: subscribed | unsubscribed | nonSubscribed
  omnisendUpdatedAt: string | Date | null; // last Omnisend activity (NOT syncedAt)
  lastTrackingAt: string | Date | null; // most recent on-site tracking event
  hasSmsEngagement?: boolean; // engaged over SMS but not email
  hasWhatsappEngagement?: boolean; // engaged over WhatsApp but not email
  now?: Date;
}

const DAY = 86_400_000;
const EMAIL_FRESH_DAYS = 90; // Omnisend activity within → "fresh" email signal
const SITE_FRESH_DAYS = 60; // tracking activity within → "fresh" site signal

function daysSince(value: string | Date | null, now: Date): number | null {
  if (value == null) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return (now.getTime() - d.getTime()) / DAY;
}

export function engagementBand(input: EngagementInput): EngagementBand {
  const now = input.now ?? new Date();

  // Hard stop: an explicit unsubscribe trumps everything.
  if (input.status === "unsubscribed") return "unsubscribed";

  const emailDays = daysSince(input.omnisendUpdatedAt, now);
  const siteDays = daysSince(input.lastTrackingAt, now);
  const emailFresh = emailDays != null && emailDays <= EMAIL_FRESH_DAYS;
  const siteFresh = siteDays != null && siteDays <= SITE_FRESH_DAYS;

  // Channel exclusivity: when email isn't a live channel but another is.
  const emailLive = input.status === "subscribed" && emailFresh;
  if (!emailLive) {
    if (input.hasSmsEngagement) return "sms_only";
    if (input.hasWhatsappEngagement) return "whatsapp_only";
  }

  const fresh = (emailFresh ? 1 : 0) + (siteFresh ? 1 : 0);
  if (fresh >= 2) return "highly";
  if (fresh === 1) return "moderately";
  return "not_engaging";
}

/** True when we have ANY engagement signal at all — a known Omnisend status,
 * recorded Omnisend activity, an on-site tracking event, or per-channel
 * engagement. When false, `engagementBand` returns "not_engaging" purely for
 * lack of data, so callers should SUPPRESS the badge rather than imply the
 * account is disengaged. */
export function hasEngagementSignal(input: EngagementInput): boolean {
  return (
    input.status != null ||
    input.omnisendUpdatedAt != null ||
    input.lastTrackingAt != null ||
    Boolean(input.hasSmsEngagement) ||
    Boolean(input.hasWhatsappEngagement)
  );
}

export const ENGAGEMENT_LABELS: Record<EngagementBand, string> = {
  highly: "Highly engaging",
  moderately: "Moderately engaging",
  not_engaging: "Not engaging",
  unsubscribed: "Unsubscribed",
  sms_only: "SMS only",
  whatsapp_only: "WhatsApp only",
};

export function engagementBadgeClass(band: EngagementBand): string {
  switch (band) {
    case "highly":
      return "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300";
    case "moderately":
      return "bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300";
    case "unsubscribed":
      return "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300";
    case "sms_only":
    case "whatsapp_only":
      return "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300";
    default:
      return "bg-muted text-muted-foreground";
  }
}
