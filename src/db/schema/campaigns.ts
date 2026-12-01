import {
  pgTable,
  integer,
  text,
  jsonb,
  serial,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { SegmentCriteria } from "@/lib/segments/types";
import type {
  CampaignChannel,
  CampaignStatus,
  CampaignSendStatus,
  CampaignSkipReason,
  CampaignAbTest,
  CampaignAudienceKind,
  EmailEventType,
} from "@/lib/campaigns/types";
import type { BookPicks } from "@/lib/dynamic-newsletters/books";
import { ts, projectScope } from "./_core";

/* ------------------------------------------------------------------ */
/* Campaigns — one-shot broadcasts (campaigns plugin)                  */
/* ------------------------------------------------------------------ */

/** A one-shot broadcast to a segment over one channel. Audience + content are
 * snapshots taken at schedule time (criteria/segmentName/subject/body), so
 * later segment/template edits never change a scheduled campaign. Counters are
 * cheap caches; campaign_sends is the source of truth. */
export const campaigns = pgTable(
  "campaigns",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    name: text().notNull(),
    channel: text().$type<CampaignChannel>().notNull(),
    segmentId: integer(), // provenance/display only
    segmentName: text(),
    criteria: jsonb().$type<SegmentCriteria | null>(), // snapshot at schedule time
    templateId: integer(), // provenance only — body is the snapshot
    subject: text(), // email only
    body: text().notNull().default(""),
    /** GrapesJS/MJML project JSON — the re-editable source of the email design.
     * `body` holds the compiled, email-client-safe HTML that actually sends. */
    designDoc: jsonb().$type<unknown | null>(),
    /** Dynamic newsletters plugin: the books the author picked for the
     * "Books for this reader" block, in order. `body` carries {book_N_*}
     * tokens that the send fills per recipient; null = no books block. */
    bookPicks: jsonb().$type<BookPicks | null>(),
    /** Subject A/B config + engine-owned phase/winner state; null = no test. */
    abTest: jsonb().$type<CampaignAbTest | null>(),
    /** How the audience materializes: a segment (default) or the non-openers
     * of a previous email campaign (resend). */
    audienceKind: text().$type<CampaignAudienceKind>().notNull().default("segment"),
    sourceCampaignId: integer(), // non_openers → the campaign being resent
    status: text().$type<CampaignStatus>().notNull().default("draft"),
    scheduledAt: ts(),
    startedAt: ts(),
    completedAt: ts(),
    recipientCount: integer().notNull().default(0),
    sentCount: integer().notNull().default(0),
    failedCount: integer().notNull().default(0),
    skippedCount: integer().notNull().default(0),
    /** Unique engagement counters (first-touch per recipient; email_events is the log). */
    openCount: integer().notNull().default(0),
    clickCount: integer().notNull().default(0),
    unsubscribeCount: integer().notNull().default(0),
    lastError: text(),
    createdBy: integer().notNull(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [index("campaigns_due_idx").on(t.status, t.scheduledAt)],
);

/** Per-recipient send log. The unique (campaignId, customerKey) is the
 * idempotency keystone — a recipient materializes at most one row, so
 * overlapping cron ticks can never double-send (mirrors auto_action_dedupe).
 * Consent is checked at SEND time, never at materialization. */
export const campaignSends = pgTable(
  "campaign_sends",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    campaignId: integer().notNull(),
    customerKey: text().notNull(),
    status: text().$type<CampaignSendStatus>().notNull().default("pending"),
    /** A/B: which subject this recipient gets (test sample at materialization;
     * the held remainder inherits the winner at decision time). */
    variant: text().$type<"a" | "b" | null>(),
    toAddr: text(),
    messageId: integer(), // fk → messages.id (logged send)
    skipReason: text().$type<CampaignSkipReason | null>(),
    error: text(),
    sentAt: ts(),
    /** First-touch engagement (a click backfills the open — a click proves one). */
    openedAt: ts(),
    clickedAt: ts(),
    unsubscribedAt: ts(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    uniqueIndex("campaign_send_dedupe").on(t.campaignId, t.customerKey),
    index("campaign_send_queue_idx").on(t.campaignId, t.status),
  ],
);

/** Append-only email engagement log (open pixel / click redirect / unsubscribe)
 * written by the public /api/public/e endpoints. campaign_sends carries the
 * first-touch timestamps; this backs per-link click tables and event history.
 * actionId is reserved for automation sends (tracking them is a follow-up). */
export const emailEvents = pgTable(
  "email_events",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    campaignId: integer(),
    sendId: integer(), // fk → campaign_sends.id
    actionId: integer(), // fk → automation_actions.id (future)
    customerKey: text().notNull(),
    type: text().$type<EmailEventType>().notNull(),
    url: text(), // click target
    userAgent: text(),
    createdAt: ts().defaultNow(),
  },
  (t) => [
    index("email_events_campaign_idx").on(t.campaignId, t.type),
    index("email_events_send_idx").on(t.sendId),
    index("email_events_customer_idx").on(t.customerKey),
  ],
);

export type Campaign = typeof campaigns.$inferSelect;
export type CampaignSend = typeof campaignSends.$inferSelect;
export type EmailEvent = typeof emailEvents.$inferSelect;
