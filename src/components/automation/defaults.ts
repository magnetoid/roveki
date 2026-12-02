/** Client-safe option lists + step factories for the automation builder. */
import type { AutomationStep, StepKind } from "@/lib/automation/types";
import type { MessageChannel } from "@/lib/messaging";

export const CHANNEL_OPTIONS: { value: MessageChannel; label: string }[] = [
  { value: "email", label: "Email" },
  { value: "sms", label: "SMS" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "telegram", label: "Telegram (broadcast)" },
];

export const EVENT_OPTIONS = [
  { value: "reorder_due", label: "Reorder due / overdue" },
  { value: "lifecycle_change", label: "Reaches a lifecycle stage" },
  { value: "tag_added", label: "Gets a tag" },
] as const;

export const LIFECYCLE_STAGES = ["New", "Active", "At-Risk", "Lapsed", "Churned"];

/** Curated condition fields (a subset of the segment DSL) for the condition step. */
export const CONDITION_FIELDS = [
  { value: "lifecycleStage", label: "Lifecycle stage", kind: "text" },
  { value: "rfmSegment", label: "RFM segment", kind: "text" },
  { value: "reorderStatus", label: "Reorder status", kind: "text" },
  { value: "frequencyBand", label: "Frequency band", kind: "text" },
  { value: "totalSpent", label: "Total spent", kind: "num" },
  { value: "recencyDays", label: "Days since last order", kind: "num" },
  { value: "ordersCount", label: "Orders count", kind: "num" },
  { value: "hasTag", label: "Has tag", kind: "tag" },
] as const;

export const OP_OPTIONS = [
  { value: "eq", label: "is" },
  { value: "ne", label: "is not" },
  { value: "gt", label: ">" },
  { value: "gte", label: "≥" },
  { value: "lt", label: "<" },
  { value: "lte", label: "≤" },
] as const;

export const STEP_PICKER: { kind: StepKind; label: string; hint: string }[] = [
  { kind: "send_message", label: "Send message", hint: "Email / SMS / WhatsApp / Telegram" },
  { kind: "wait", label: "Wait", hint: "Delay before the next step" },
  { kind: "condition", label: "Condition", hint: "Branch on a customer rule" },
  { kind: "split", label: "A/B split", hint: "Randomly branch a % down each path" },
  { kind: "add_tag", label: "Add tag", hint: "Tag the customer" },
  { kind: "create_task", label: "Create task", hint: "Task for the account owner" },
];

/** `storeOn` false: a new condition step starts on a non-store field. */
export function newStep(kind: StepKind, storeOn = true): AutomationStep {
  switch (kind) {
    case "send_message":
      return { kind, channel: "email", subject: "", body: "" };
    case "wait":
      return { kind, unit: "days", amount: 3 };
    case "condition":
      return { kind, criteria: { match: "all", conditions: [storeOn ? { field: "lifecycleStage", op: "eq", value: "" } : { field: "hasTag", op: "eq", tag: "" }] }, onFalse: "skip_to_end" };
    case "split":
      return { kind, percentA: 50 };
    case "add_tag":
      return { kind, tag: "" };
    case "create_task":
      return { kind, title: "", priority: "normal" };
  }
}
