/** AI call-insight types (client-safe, no DB import — imported by schema.ts
 * for jsonb $type<>() and by the Calls UI). */

export interface CallActionItem {
  title: string;
  priority: "low" | "normal" | "high";
  /** Suggested due date, days from the call. */
  dueInDays: number;
  /** Set client-side once a task was created from this item. */
  taskId?: number;
}

export interface CallFollowUp {
  subject: string;
  body: string;
}

export type CallSentiment = "positive" | "neutral" | "negative";

export type CallAiStatus = "none" | "pending" | "done" | "failed" | "unconfigured";
