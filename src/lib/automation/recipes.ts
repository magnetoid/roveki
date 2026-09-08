/**
 * Prebuilt automation recipes — starting points that drop a ready-made
 * trigger + step sequence onto a new automation (disabled, approval-first).
 * Every recipe uses ONLY existing trigger + step kinds so it compiles and runs
 * without any engine change. Client-safe (types only).
 */
import type { AutomationTrigger, AutomationStep } from "@/lib/automation/types";

export interface AutomationRecipe {
  id: string;
  name: string;
  description: string;
  category: string;
  trigger: AutomationTrigger;
  steps: AutomationStep[];
}

/** The tag a landing-page lead gets (Phase 4) — the welcome recipe listens for it. */
export const LANDING_LEAD_TAG = "Landing lead";

export const AUTOMATION_RECIPES: AutomationRecipe[] = [
  {
    id: "welcome_lead",
    name: "Welcome new leads",
    description: "When someone becomes a lead (e.g. submits a landing-page form), send a friendly intro, wait, then a gentle nudge.",
    category: "Acquisition",
    trigger: { type: "event", event: "tag_added", tag: LANDING_LEAD_TAG },
    steps: [
      {
        kind: "send_message",
        channel: "email",
        subject: "Welcome, {name} 👋",
        body: "Hi {name},\n\nThanks for your interest in {clinic}! We're a UK skincare distributor and we're glad you're here. Reply to this email any time — a real person reads it.\n\nWarmly,\nThe team",
      },
      { kind: "wait", unit: "days", amount: 3 },
      {
        kind: "send_message",
        channel: "email",
        subject: "Anything we can help with, {name}?",
        body: "Hi {name},\n\nJust checking in — is there a product or range you'd like samples of or more detail on? Happy to point you in the right direction.\n\nBest,\nThe team",
      },
    ],
  },
  {
    id: "reorder_reminder",
    name: "Reorder reminder",
    description: "When a customer is due (or overdue) to reorder, remind them — and flag the account owner to follow up if it's a big account.",
    category: "Retention",
    trigger: { type: "event", event: "reorder_due" },
    steps: [
      {
        kind: "send_message",
        channel: "email",
        subject: "Time to restock, {name}?",
        body: "Hi {name},\n\nBased on your last order you may be running low. Reordering takes a couple of minutes — reply and we'll sort it, or order online any time.\n\nThanks,\n{clinic}'s account team",
      },
      { kind: "wait", unit: "days", amount: 5 },
      {
        kind: "create_task",
        title: "Follow up on reorder reminder",
        taskType: "follow_up",
        priority: "normal",
        dueInDays: 1,
        body: "Reorder reminder sent 5 days ago with no order yet — a quick personal call may help.",
      },
    ],
  },
  {
    id: "winback_lapsed",
    name: "Win back lapsed customers",
    description: "When a customer slips to the Lapsed lifecycle stage, send a we-miss-you note, wait, then a stronger incentive.",
    category: "Retention",
    trigger: { type: "event", event: "lifecycle_change", toStage: "Lapsed" },
    steps: [
      {
        kind: "send_message",
        channel: "email",
        subject: "We've missed you, {name}",
        body: "Hi {name},\n\nIt's been a while! We've added new products since your last order. If there's a reason you paused with us, we'd genuinely like to hear it.\n\n{clinic}'s team",
      },
      { kind: "wait", unit: "days", amount: 7 },
      {
        kind: "send_message",
        channel: "email",
        subject: "A little something to welcome you back",
        body: "Hi {name},\n\nWe'd love to earn your next order — reply and we'll set up a returning-customer offer for you.\n\nBest,\nThe team",
      },
    ],
  },
  {
    id: "post_first_order",
    name: "Post-first-order check-in",
    description: "For customers who've placed exactly one order, check they're happy and invite a second order once they've had time to try things.",
    category: "Onboarding",
    trigger: {
      type: "segment",
      criteria: { match: "all", conditions: [{ field: "ordersCount", op: "eq", value: 1 }] },
    },
    steps: [
      { kind: "wait", unit: "days", amount: 7 },
      {
        kind: "send_message",
        channel: "email",
        subject: "How's it going, {name}?",
        body: "Hi {name},\n\nHope your first order arrived safely and you're getting on well with everything. Any questions on usage or what pairs well together — just reply.\n\n{clinic}'s team",
      },
      {
        kind: "condition",
        criteria: { match: "all", conditions: [{ field: "ordersCount", op: "eq", value: 1 }] },
        onFalse: "skip_to_end",
      },
      { kind: "wait", unit: "days", amount: 7 },
      {
        kind: "send_message",
        channel: "email",
        subject: "Ready for round two?",
        body: "Hi {name},\n\nIf you're running low or want to try something new, we're here. Reply and we'll recommend based on what you bought.\n\nBest,\nThe team",
      },
    ],
  },
  {
    id: "vip_thankyou",
    name: "VIP thank-you",
    description: "Recognise your highest-value customers with a personal thank-you and an account-owner task to reach out.",
    category: "Loyalty",
    trigger: {
      type: "segment",
      criteria: { match: "all", conditions: [{ field: "rfmSegment", op: "eq", value: "Champions" }] },
    },
    steps: [
      {
        kind: "send_message",
        channel: "email",
        subject: "Thank you, {name} — you're one of our best",
        body: "Hi {name},\n\nWe don't say it enough: thank you for being one of {clinic}'s most valued customers. If there's ever anything you need prioritised, tell us and it's done.\n\nWith appreciation,\nThe team",
      },
      {
        kind: "create_task",
        title: "Personal outreach to VIP customer",
        taskType: "call",
        priority: "high",
        dueInDays: 2,
        body: "VIP (Champions) customer — give them a personal call to say thanks and ask how we can serve them better.",
      },
    ],
  },
];

export function getRecipe(id: string): AutomationRecipe | null {
  return AUTOMATION_RECIPES.find((r) => r.id === id) ?? null;
}
