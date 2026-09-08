/**
 * AI segment generator — turns a natural-language description into a valid
 * SegmentCriteria. Uses the shared model helper (Vercel AI Gateway) and
 * constrains the model to id-free fields (scalars, tags, spend-window, reorder/
 * lifecycle/RFM enums) so it never has to invent product/category ids.
 */
import { aiComplete, extractJson } from "@/lib/crm/ai-summary";
import type { SegmentCriteria, Condition, Comparator, ConditionField } from "@/lib/segments/types";
import { HEALTH_STATUSES } from "@/lib/analytics/scoring";

const COMPARATORS: Comparator[] = ["eq", "ne", "gt", "gte", "lt", "lte", "in", "not_in", "between", "is_null", "not_null"];

/** Fields the AI may use — deliberately excludes product/category id fields. */
const SCALAR_FIELDS = [
  "ordersCount", "paidOrdersCount", "totalSpent", "aov", "recencyDays", "frequency365",
  "tenureDays", "avgInterpurchaseDays", "daysUntilDue", "reorderStatus", "rfmSegment",
  "lifecycleStage", "frequencyBand", "clv", "cohortMonth",
  "churnRisk", "predictedClv", "healthScore", "healthStatus",
];
const SPECIAL_FIELDS = ["spentInLastDays", "hasTag", "notHasTag"];
const ALLOWED_FIELDS = new Set<string>([...SCALAR_FIELDS, ...SPECIAL_FIELDS]);

const ENUMS = {
  rfmSegment: ["Champions", "Loyal Customers", "Potential Loyalist", "Promising", "New Customers", "Needs Attention", "At Risk", "Can't Lose Them", "Hibernating", "Lost"],
  lifecycleStage: ["New", "Active", "At-Risk", "Lapsed", "Churned"],
  frequencyBand: ["one_time", "occasional", "regular", "frequent_vip"],
  reorderStatus: ["overdue", "due_soon", "coming_up", "not_yet", "unknown"],
  healthStatus: [...HEALTH_STATUSES],
};

const SYSTEM = [
  "You convert a natural-language description of a customer group into a JSON segment definition for a UK B2B skincare/aesthetics distributor CRM.",
  "All money is ex-VAT and in GBP. Customers are clinics/professionals.",
  "",
  "Respond with STRICT minified JSON ONLY, no prose, of shape:",
  '{"name": string, "category": one of ["rfm","lifecycle","frequency","replenishment","value","crosssell","custom"], "criteria": {"match": "all"|"any", "conditions": Condition[]}}',
  "",
  "A Condition is: {\"field\": string, \"op\": one of [" + COMPARATORS.map((c) => `"${c}"`).join(",") + "], \"value\": string|number|array, and optionally \"days\": number (for spentInLastDays) or \"tag\": string (for hasTag/notHasTag)}.",
  "",
  "Allowed fields ONLY:",
  "- Numbers (use gt/gte/lt/lte/between): ordersCount, paidOrdersCount, totalSpent, aov, recencyDays (days since last order), frequency365 (orders in last 365d), tenureDays, avgInterpurchaseDays, daysUntilDue, clv (lifetime value), churnRisk (0-100, higher = likelier to stop buying), predictedClv (predicted future value, ex-VAT), healthScore (0-100, higher = healthier).",
  "- Enums (use eq/ne/in): rfmSegment ∈ " + JSON.stringify(ENUMS.rfmSegment) + "; lifecycleStage ∈ " + JSON.stringify(ENUMS.lifecycleStage) + "; frequencyBand ∈ " + JSON.stringify(ENUMS.frequencyBand) + "; reorderStatus ∈ " + JSON.stringify(ENUMS.reorderStatus) + "; healthStatus ∈ " + JSON.stringify(ENUMS.healthStatus) + ".",
  "- churnRisk, predictedClv, healthScore and healthStatus are only computed for customers who have ordered; prefer POSITIVE comparisons (gte/lte/eq) on them, because a negative one (ne/not_in) also matches contacts the model has never scored.",
  "- spentInLastDays: spend in a rolling window — set \"days\" and use op+value on the amount, e.g. {\"field\":\"spentInLastDays\",\"op\":\"gte\",\"days\":60,\"value\":1000}.",
  "- hasTag / notHasTag: a manual tag — set \"tag\" to the tag name.",
  "",
  "Do NOT use any product or category fields (you don't have product ids). Prefer the simplest set of conditions that captures the intent. Pick a short descriptive name and the best-fit category.",
  "Examples:",
  '"VIP clinics who haven\'t ordered in 60 days" → {"name":"VIP — quiet 60 days","category":"lifecycle","criteria":{"match":"all","conditions":[{"field":"frequencyBand","op":"eq","value":"frequent_vip"},{"field":"recencyDays","op":"gte","value":60}]}}',
  '"Spent over £2000 in the last 90 days" → {"name":"High spend — last 90 days","category":"value","criteria":{"match":"all","conditions":[{"field":"spentInLastDays","op":"gte","days":90,"value":2000}]}}',
].join("\n");

const VALID_CATEGORIES = new Set(["rfm", "lifecycle", "frequency", "replenishment", "value", "crosssell", "custom"]);

export interface GeneratedSegment {
  name: string;
  category: string;
  criteria: SegmentCriteria;
}

/** Validate + clean one condition; returns null if it can't be salvaged.
 * Also reused by the automation generator for trigger/condition criteria. */
export function cleanCondition(raw: unknown): Condition | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const field = String(r.field ?? "");
  if (!ALLOWED_FIELDS.has(field)) return null;
  const op = String(r.op ?? "eq") as Comparator;
  if (!COMPARATORS.includes(op)) return null;
  const cond: Condition = { field: field as ConditionField, op };
  if (r.value !== undefined) cond.value = r.value as Condition["value"];
  if (field === "spentInLastDays") {
    const days = Number(r.days);
    if (!Number.isFinite(days) || days <= 0) return null;
    cond.days = Math.round(days);
  }
  if (field === "hasTag" || field === "notHasTag") {
    const tag = String(r.tag ?? r.value ?? "").trim();
    if (!tag) return null;
    cond.tag = tag;
  }
  return cond;
}

/** Parse + validate a model's JSON response into a clean segment. Pure (no AI call) so it's testable. */
export function parseGeneratedSegment(text: string): GeneratedSegment {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(extractJson(text));
  } catch {
    throw new Error("The AI didn't return a usable segment. Try rephrasing your description.");
  }

  const criteriaRaw = (parsed.criteria ?? {}) as Record<string, unknown>;
  const match = criteriaRaw.match === "any" ? "any" : "all";
  const conditions = Array.isArray(criteriaRaw.conditions)
    ? criteriaRaw.conditions.map(cleanCondition).filter((c): c is Condition => c !== null)
    : [];
  if (conditions.length === 0) {
    throw new Error("Couldn't derive any valid rules from that description. Add more specifics (spend, recency, lifecycle…).");
  }

  const category = VALID_CATEGORIES.has(String(parsed.category)) ? String(parsed.category) : "custom";
  const name = String(parsed.name ?? "").trim().slice(0, 80) || "AI segment";
  return { name, category, criteria: { match, conditions } };
}

export async function generateSegment(description: string): Promise<GeneratedSegment> {
  const { text } = await aiComplete(description.trim().slice(0, 500), SYSTEM);
  return parseGeneratedSegment(text);
}
