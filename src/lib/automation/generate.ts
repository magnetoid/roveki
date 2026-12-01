/**
 * AI automation generator — turns a natural-language description ("win back
 * VIPs who went quiet: email them, wait a week, if still no order create a
 * task") into a valid draft automation (trigger + steps). Mirrors the segment
 * generator: strict JSON contract, defensive parse, everything the model
 * returns is validated field-by-field. The draft is created DISABLED with
 * autoSend off — a human reviews it in the builder before anything runs.
 * Message copy is written in the brand's voice via the Brand profile
 * (Settings → Brand) when one is filled in.
 */
import { aiComplete, extractJson } from "@/lib/crm/ai-summary";
import { brandContext } from "@/lib/brand";
import { cleanCondition } from "@/lib/segments/generate";
import { STORE_AUTOMATION_EVENTS } from "@/lib/store/visibility";
import type { SegmentCriteria, Condition } from "@/lib/segments/types";
import type {
  AutomationTrigger,
  AutomationStep,
  AutomationEvent,
  SendMessageStep,
  ConditionStep,
} from "@/lib/automation/types";

const MAX_STEPS = 12;
const CHANNELS = ["email", "sms", "whatsapp"] as const; // telegram is broadcast-only — not for per-customer drips
const EVENTS: AutomationEvent[] = ["reorder_due", "lifecycle_change", "tag_added"];
const LIFECYCLE_STAGES = ["New", "Active", "At-Risk", "Lapsed", "Churned"];

/** With the Online store off, no order-derived data exists, so the only rule a flow can
 * key on is a manual tag. (Every other condition field is computed from orders.) */
const NO_STORE_CONDITION_FIELDS: ReadonlySet<string> = new Set(["hasTag", "notHasTag"]);

const eventAllowed = (event: string, storeOn: boolean) =>
  (EVENTS as string[]).includes(event) && (storeOn || !STORE_AUTOMATION_EVENTS.has(event));

function buildSystem(storeOn: boolean): string {
  const lines: string[] = [
    "You design a CRM marketing automation for a UK B2B business (customers are businesses and professionals; money is GBP ex-VAT).",
    "An automation = one TRIGGER (who gets enrolled) + an ORDERED list of STEPS executed per customer.",
    "",
    "Respond with STRICT minified JSON ONLY, no prose, of shape:",
    '{"name": string, "description": string, "trigger": Trigger, "steps": Step[]}',
    "",
    "Trigger is ONE of:",
    '- {"type":"segment","criteria":{"match":"all"|"any","conditions":Condition[]}} — enrolls customers matching rules.',
  ];
  if (storeOn) {
    lines.push(
      '- {"type":"event","event":"reorder_due"} — enrolls when a customer becomes due/overdue to reorder.',
      '- {"type":"event","event":"lifecycle_change","toStage": one of ' + JSON.stringify(LIFECYCLE_STAGES) + "}",
    );
  }
  lines.push(
    '- {"type":"event","event":"tag_added","tag": string}',
    '- {"type":"manual"} — staff enroll customers by hand.',
    "",
  );
  if (storeOn) {
    lines.push(
      "A Condition is the same DSL as segments: {\"field\",\"op\",\"value\",...}. Allowed fields: ordersCount, paidOrdersCount, totalSpent, aov, recencyDays (days since last order), frequency365, tenureDays, avgInterpurchaseDays, daysUntilDue, clv (numbers; ops gt/gte/lt/lte/between); rfmSegment, lifecycleStage ∈ " + JSON.stringify(LIFECYCLE_STAGES) + ", frequencyBand ∈ [\"one_time\",\"occasional\",\"regular\",\"frequent_vip\"], reorderStatus ∈ [\"overdue\",\"due_soon\",\"coming_up\",\"not_yet\",\"unknown\"] (enums; ops eq/ne/in); spentInLastDays (set \"days\" + op/value on amount); hasTag/notHasTag (set \"tag\").",
    );
  } else {
    lines.push(
      "This business has no online store, so there is no order data. A Condition is {\"field\",\"op\",\"value\",...} and the ONLY allowed fields are hasTag/notHasTag (set \"tag\" to the tag name; op eq). Never use order, spend, recency, lifecycle, reorder or RFM fields.",
    );
  }
  lines.push(
    "",
    "Step is ONE of:",
    '- {"kind":"send_message","channel":"email"|"sms"|"whatsapp","subject":string (email only),"body":string} — body is plain text, ready to send, written to the customer. Personalize with the merge tag {{first_name}} only.',
    '- {"kind":"wait","unit":"hours"|"days","amount":number}',
    '- {"kind":"condition","criteria":{"match":"all"|"any","conditions":Condition[]},"onFalse":"skip_to_end"|"skip_next"} — when false: skip_to_end stops, skip_next skips just the next step.',
    '- {"kind":"add_tag","tag":string}',
    '- {"kind":"create_task","title":string,"priority":"low"|"normal"|"high","dueInDays":number,"body":string} — a task for the sales team.',
    "",
  );
  if (storeOn) {
    lines.push(
      "Rules: 2-8 steps. Always put a wait between two messages (min 2 days). Prefer email for long copy, sms for short nudges. Use a condition to check engagement (e.g. recencyDays) before follow-ups. End multi-touch flows with a create_task so a human picks up non-responders. Never invent discounts, prices or product claims.",
      "Example:",
      '{"name":"Win-back — quiet VIPs","description":"Re-engage frequent buyers with no order in 60 days","trigger":{"type":"segment","criteria":{"match":"all","conditions":[{"field":"frequencyBand","op":"eq","value":"frequent_vip"},{"field":"recencyDays","op":"gte","value":60}]}},"steps":[{"kind":"send_message","channel":"email","subject":"We\'ve missed you","body":"Hi {{first_name}},\\n\\nIt\'s been a little while since your last order..."},{"kind":"wait","unit":"days","amount":7},{"kind":"condition","criteria":{"match":"all","conditions":[{"field":"recencyDays","op":"gte","value":60}]},"onFalse":"skip_to_end"},{"kind":"create_task","title":"Call quiet VIP","priority":"high","dueInDays":3,"body":"No response to the win-back email — call them."}]}',
    );
  } else {
    lines.push(
      "Rules: 2-8 steps. Always put a wait between two messages (min 2 days). Prefer email for long copy, sms for short nudges. End multi-touch flows with a create_task so a human picks up non-responders. Never invent discounts, prices or product claims.",
      "Example:",
      '{"name":"Welcome follow-up","description":"Follow up with contacts tagged as new leads","trigger":{"type":"event","event":"tag_added","tag":"new-lead"},"steps":[{"kind":"send_message","channel":"email","subject":"Nice to meet you","body":"Hi {{first_name}},\\n\\nThanks for getting in touch..."},{"kind":"wait","unit":"days","amount":5},{"kind":"create_task","title":"Follow up with new lead","priority":"normal","dueInDays":2,"body":"Check whether they replied to the welcome email."}]}',
    );
  }
  return lines.join("\n");
}

function cleanCriteria(raw: unknown, storeOn: boolean): SegmentCriteria | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const conditions = Array.isArray(r.conditions)
    ? r.conditions
        .map(cleanCondition)
        .filter((c): c is Condition => c !== null && (storeOn || NO_STORE_CONDITION_FIELDS.has(c.field)))
    : [];
  if (!conditions.length) return null;
  return { match: r.match === "any" ? "any" : "all", conditions };
}

function cleanTrigger(raw: unknown, storeOn: boolean): AutomationTrigger | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.type === "manual") return { type: "manual" };
  if (r.type === "segment") {
    const criteria = cleanCriteria(r.criteria, storeOn);
    return criteria ? { type: "segment", criteria } : null;
  }
  if (r.type === "event") {
    const event = String(r.event ?? "") as AutomationEvent;
    if (!eventAllowed(event, storeOn)) return null;
    const t: AutomationTrigger = { type: "event", event };
    if (event === "lifecycle_change") {
      const stage = String(r.toStage ?? "");
      if (!LIFECYCLE_STAGES.includes(stage)) return null;
      t.toStage = stage;
    }
    if (event === "tag_added") {
      const tag = String(r.tag ?? "").trim();
      if (!tag) return null;
      t.tag = tag;
    }
    return t;
  }
  return null;
}

function cleanStep(raw: unknown, storeOn: boolean): AutomationStep | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  switch (r.kind) {
    case "send_message": {
      const channel = String(r.channel ?? "") as SendMessageStep["channel"];
      if (!(CHANNELS as readonly string[]).includes(channel)) return null;
      const body = String(r.body ?? "").trim();
      if (!body) return null;
      const step: SendMessageStep = { kind: "send_message", channel, body: body.slice(0, 8000) };
      const subject = String(r.subject ?? "").trim();
      if (channel === "email" && subject) step.subject = subject.slice(0, 200);
      return step;
    }
    case "wait": {
      const unit = r.unit === "hours" ? "hours" : "days";
      const amount = Math.round(Number(r.amount));
      if (!Number.isFinite(amount) || amount <= 0) return null;
      return { kind: "wait", unit, amount: Math.min(amount, unit === "hours" ? 720 : 90) };
    }
    case "condition": {
      const criteria = cleanCriteria(r.criteria, storeOn);
      if (!criteria) return null;
      const step: ConditionStep = {
        kind: "condition",
        criteria,
        onFalse: r.onFalse === "skip_next" ? "skip_next" : "skip_to_end",
      };
      return step;
    }
    case "add_tag": {
      const tag = String(r.tag ?? "").trim();
      return tag ? { kind: "add_tag", tag: tag.slice(0, 60) } : null;
    }
    case "create_task": {
      const title = String(r.title ?? "").trim();
      if (!title) return null;
      const priority = r.priority === "low" || r.priority === "high" ? r.priority : "normal";
      const due = Math.round(Number(r.dueInDays));
      return {
        kind: "create_task",
        title: title.slice(0, 160),
        priority,
        dueInDays: Number.isFinite(due) && due > 0 ? Math.min(due, 60) : 3,
        body: String(r.body ?? "").trim().slice(0, 2000) || undefined,
      };
    }
    default:
      return null;
  }
}

export interface GeneratedAutomation {
  name: string;
  description: string;
  trigger: AutomationTrigger;
  steps: AutomationStep[];
}

/** Parse + validate a model reply into a clean draft. Pure (no AI call) so it's testable. */
export function parseGeneratedAutomation(text: string, storeOn = true): GeneratedAutomation {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(extractJson(text)) as Record<string, unknown>;
  } catch {
    throw new Error("The AI didn't return a usable automation. Try rephrasing your description.");
  }

  const trigger = cleanTrigger(parsed.trigger, storeOn);
  if (!trigger) throw new Error("Couldn't derive a valid trigger. Say who should enter the flow (a segment, an event, or manual).");

  const steps = (Array.isArray(parsed.steps) ? parsed.steps : [])
    .map((x) => cleanStep(x, storeOn))
    .filter((s): s is AutomationStep => s !== null)
    .slice(0, MAX_STEPS);
  if (!steps.length) throw new Error("Couldn't derive any valid steps. Describe what should happen (send, wait, check, task…).");

  const name = String(parsed.name ?? "").trim().slice(0, 80) || "AI automation";
  const description = String(parsed.description ?? "").trim().slice(0, 300);
  return { name, description, trigger, steps };
}

/** `storeOn: false` (the Online store switch is off) keeps store events and
 * order-derived rules out of both the prompt and what the parser accepts. */
export async function generateAutomation(
  description: string,
  opts: { storeOn?: boolean } = {},
): Promise<GeneratedAutomation> {
  const storeOn = opts.storeOn !== false;
  const brand = await brandContext();
  const base = buildSystem(storeOn);
  const system = brand ? `${base}\n\n${brand}` : base;
  // A whole flow with several message bodies needs real output room.
  const { text } = await aiComplete(description.trim().slice(0, 1000), system, { maxTokens: 3000 });
  return parseGeneratedAutomation(text, storeOn);
}
