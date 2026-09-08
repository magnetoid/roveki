/**
 * Campaigns (§plugins) — one-shot consent-gated broadcasts to a segment.
 * Client-safe: types only, no DB imports (schema.ts imports from here).
 *
 * Lifecycle: draft → scheduled → sending → sent | partial | failed, with
 * canceled reachable from draft/scheduled/sending. Content and audience are
 * SNAPSHOTS taken at schedule time — a scheduled campaign never changes when
 * the segment or template is edited later (cancel → duplicate to edit).
 */

/** Telegram is deliberately excluded — its sender is a channel broadcast, not per-recipient. */
export type CampaignChannel = "email" | "sms" | "whatsapp";

export type CampaignStatus =
  | "draft"
  | "scheduled"
  | "sending"
  | "sent" // every recipient sent (consent-skips allowed)
  | "partial" // some sent, some failed
  | "failed" // nothing sent
  | "canceled";

/** `held` = the A/B remainder waiting for the winner decision — invisible to
 * the drainer (it claims `pending` only) but still an OPEN row for finalize/cancel. */
export type CampaignSendStatus = "pending" | "sending" | "sent" | "failed" | "skipped" | "held";

/** Send statuses that mean "this campaign still has work in flight" — the ONE
 * source consumed by finalizeIfDone and cancelCampaign so `held` can never
 * leak into a terminal state. */
export const OPEN_SEND_STATUSES = ["pending", "sending", "held"] as const;

export type CampaignSkipReason = "do_not_contact" | "unsubscribed" | "no_recipient" | "canceled";

/** Recipient-level email engagement recorded by the public /api/public/e endpoints. */
export type EmailEventType = "open" | "click" | "unsubscribe";

/** How the audience materializes at schedule time. */
export type CampaignAudienceKind = "segment" | "non_openers";

/** Subject-line A/B config + engine-owned state. Sample recipients split
 * evenly between A and B; the remainder is `held` until the winner decision
 * (derived from startedAt + decideAfterHours — no separate clock to drift). */
export interface CampaignAbTest {
  enabled: boolean;
  subjectB: string;
  /** % of the audience used for the test (split A/B). */
  samplePct: number; // 5–50
  winnerMetric: "opens" | "clicks";
  decideAfterHours: number; // 1–168
  phase?: "testing" | "decided";
  winner?: "a" | "b";
  decidedAt?: string;
}

export const AB_SAMPLE_MIN = 5;
export const AB_SAMPLE_MAX = 50;
export const AB_DECIDE_HOURS_MIN = 1;
export const AB_DECIDE_HOURS_MAX = 168;

/** Twilio hard-rejects bodies over 1600 chars — every recipient would fail. */
export const SMS_MAX_LEN = 1600;

export const CAMPAIGN_CHANNELS: CampaignChannel[] = ["email", "sms", "whatsapp"];

export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatus, string> = {
  draft: "Draft",
  scheduled: "Scheduled",
  sending: "Sending",
  sent: "Sent",
  partial: "Partially sent",
  failed: "Failed",
  canceled: "Canceled",
};

export const SKIP_REASON_LABEL: Record<CampaignSkipReason, string> = {
  do_not_contact: "Do not contact",
  unsubscribed: "Unsubscribed",
  no_recipient: "No email/phone on file",
  canceled: "Campaign canceled",
};
