import {
  pgTable,
  integer,
  text,
  jsonb,
  serial,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { CallActionItem, CallFollowUp, CallSentiment, CallAiStatus } from "@/lib/calls/call-insight-types";
import { ts, projectScope } from "./_core";

/** Phone calls (Calls plugin). Operator-first bridge via Twilio Voice: we ring
 * the operator, then dial the client with dual-channel recording; Voice
 * Intelligence transcribes the recording so calls are searchable. A `messages`
 * row (channel='call') mirrors each completed call into the Conversations
 * feed + customer timeline. */
export const calls = pgTable(
  "calls",
  {
    ...projectScope(),
    id: serial().primaryKey(),
    customerKey: text(),
    userId: integer(), // operator who placed the call
    direction: text().notNull().default("out"),
    operatorNumber: text().notNull(), // the operator's phone (parent leg)
    clientNumber: text().notNull(), // the client dialed (child leg)
    fromNumber: text(), // caller id shown to the client
    twilioCallSid: text(), // parent-leg Call SID
    status: text().notNull().default("initiated"), // initiated | ringing | in-progress | completed | busy | no-answer | failed | canceled
    durationSec: integer(), // client-leg talk time
    recordingSid: text(),
    recordingUrl: text(), // Twilio media URI (auth required — streamed via /api/calls/[id]/recording)
    recordingDurationSec: integer(),
    transcriptSid: text(), // Voice Intelligence transcript (GT…)
    transcript: text(),
    transcriptStatus: text().notNull().default("none"), // none | pending | done | failed
    // AI insights — generated from the transcript (summary + extracted work).
    aiStatus: text().$type<CallAiStatus>().notNull().default("none"),
    aiSummary: text(),
    aiSentiment: text().$type<CallSentiment | null>(),
    aiActionItems: jsonb().$type<CallActionItem[]>().notNull().default([]),
    aiFollowUp: jsonb().$type<CallFollowUp | null>(),
    aiModel: text(),
    aiAt: ts(),
    messageId: integer(), // mirrored messages row (channel='call')
    error: text(),
    startedAt: ts(), // client answered
    endedAt: ts(),
    createdAt: ts().defaultNow(),
    updatedAt: ts().defaultNow(),
  },
  (t) => [
    index("calls_customer_idx").on(t.customerKey),
    index("calls_created_idx").on(t.createdAt),
    uniqueIndex("calls_sid_uq").on(t.twilioCallSid),
    index("calls_transcript_status_idx").on(t.transcriptStatus),
  ],
);

export type CallRow = typeof calls.$inferSelect;
