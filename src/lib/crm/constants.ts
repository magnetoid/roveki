/** Note + task taxonomies (brief §8, §9). value = stored, label = displayed. */

export const NOTE_TYPES = [
  { value: "sales", label: "Sales note" },
  { value: "complaint", label: "Complaint" },
  { value: "callback", label: "Callback" },
  { value: "pricing", label: "Pricing issue" },
  { value: "product_interest", label: "Product interest" },
  { value: "sample", label: "Sample follow-up" },
  { value: "account", label: "Account issue" },
  { value: "message", label: "Message sent" },
  { value: "note", label: "General note" },
] as const;

export const TASK_TYPES = [
  { value: "callback", label: "Callback" },
  { value: "follow_up", label: "Follow-up" },
  { value: "meeting", label: "Meeting" },
  { value: "sample", label: "Sample follow-up" },
  { value: "quote", label: "Quote follow-up" },
  { value: "complaint", label: "Complaint follow-up" },
  { value: "training", label: "Training follow-up" },
  { value: "reactivation", label: "Reactivation" },
] as const;

export const TASK_PRIORITIES = [
  { value: "low", label: "Low" },
  { value: "normal", label: "Normal" },
  { value: "high", label: "High" },
] as const;

/** WooCommerce order statuses — canonical display order + badge classes, so the
 * Orders list, order detail and the Store Pulse orders widget agree. */
export const ORDER_STATUS_ORDER = [
  "processing",
  "completed",
  "on-hold",
  "pending",
  "cancelled",
  "refunded",
  "failed",
] as const;

const ORDER_STATUS_BADGE: Record<string, string> = {
  completed: "border-emerald-300 text-emerald-700 dark:text-emerald-400",
  processing: "border-sky-300 text-sky-700 dark:text-sky-400",
  "on-hold": "border-amber-300 text-amber-700 dark:text-amber-400",
  refunded: "border-red-300 text-red-700 dark:text-red-400",
  failed: "border-red-300 text-red-700 dark:text-red-400",
  cancelled: "text-muted-foreground",
};

/** Badge border/text classes for an order status (empty string = default outline). */
export function orderStatusBadgeClass(status: string | null | undefined): string {
  return (status && ORDER_STATUS_BADGE[status]) || "";
}

/** "on-hold" → "On hold" — slug prettified and sentence-cased. */
export function orderStatusLabel(status: string | null | undefined): string {
  if (!status) return "—";
  const s = status.replace(/[-_]+/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Rank a status by ORDER_STATUS_ORDER; unknown statuses sort last. */
export function orderStatusRank(status: string): number {
  const i = (ORDER_STATUS_ORDER as readonly string[]).indexOf(status);
  return i === -1 ? ORDER_STATUS_ORDER.length : i;
}

/** Suggested manual tags (§13) — free-form tagging, these just prefill the picker. */
export const SUGGESTED_TAGS = [
  "VIP",
  "High potential",
  "Price sensitive",
  "Needs training",
  "Prodermis prospect",
  "Prodermis user",
  "Lumi Eyes user",
  "Filler buyer",
  "Toxin buyer",
  "Skin booster buyer",
  "Academy / trainer",
  "Complained before",
  "Do not discount",
  "Do not contact",
  "WhatsApp preferred",
  "Phone preferred",
  "Distributor lead",
  "Local to Nottingham",
  "London clinic",
] as const;

/** Customer types (§3). */
export const CUSTOMER_TYPES = [
  "clinic",
  "prescriber",
  "nurse",
  "doctor",
  "wholesale",
  "academy",
  "distributor",
  "other",
] as const;
export const CUSTOMER_TYPE_VALUES = CUSTOMER_TYPES as readonly string[];

/** Sales pipeline stages (§14), in order. converted/lost are terminal. */
export const DEAL_STAGES = [
  { value: "lead", label: "Lead" },
  { value: "contacted", label: "Contacted" },
  { value: "sample_sent", label: "Sample sent" },
  { value: "interested", label: "Interested" },
  { value: "quote_sent", label: "Quote sent" },
  { value: "awaiting", label: "Awaiting decision" },
  { value: "first_order", label: "First order" },
  { value: "converted", label: "Converted" },
  { value: "lost", label: "Lost" },
] as const;

export const DEAL_STAGE_VALUES = DEAL_STAGES.map((s) => s.value) as readonly string[];
export const DEAL_TERMINAL = ["converted", "lost"] as const;
export const isDealTerminal = (stage: string) => (DEAL_TERMINAL as readonly string[]).includes(stage);

/** Per-stage win probability, used for weighted-pipeline forecasting. */
export const STAGE_PROBABILITY: Record<string, number> = {
  lead: 0.05,
  contacted: 0.1,
  sample_sent: 0.2,
  interested: 0.35,
  quote_sent: 0.55,
  awaiting: 0.7,
  first_order: 0.9,
  converted: 1,
  lost: 0,
};
export const dealWinProbability = (stage: string) => STAGE_PROBABILITY[stage] ?? 0;

/** Per-stage pill colours for the pipeline badge (literal classes so Tailwind JIT
 * emits them). Terminal stages read strongest; early stages stay muted. */
const DEAL_STAGE_BADGE: Record<string, string> = {
  lead: "bg-zinc-500/10 text-zinc-600 dark:text-zinc-400",
  contacted: "bg-sky-500/10 text-sky-700 dark:text-sky-400",
  sample_sent: "bg-cyan-500/10 text-cyan-700 dark:text-cyan-400",
  interested: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-400",
  quote_sent: "bg-violet-500/10 text-violet-700 dark:text-violet-400",
  awaiting: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  first_order: "bg-teal-500/10 text-teal-700 dark:text-teal-400",
  converted: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  lost: "bg-rose-500/10 text-rose-700 dark:text-rose-400",
};
export const dealStageBadgeClass = (v: string | null | undefined): string =>
  (v && DEAL_STAGE_BADGE[v]) || "bg-muted text-muted-foreground";

/** Solid dot colour per stage (full-opacity, so the swatch actually reads) — the
 * badge classes above use a 10%-opacity fill that's too faint for a 2px dot. */
const DEAL_STAGE_DOT: Record<string, string> = {
  lead: "bg-zinc-500",
  contacted: "bg-sky-500",
  sample_sent: "bg-cyan-500",
  interested: "bg-indigo-500",
  quote_sent: "bg-violet-500",
  awaiting: "bg-amber-500",
  first_order: "bg-teal-500",
  converted: "bg-emerald-500",
  lost: "bg-rose-500",
};
export const dealStageDotClass = (v: string | null | undefined): string =>
  (v && DEAL_STAGE_DOT[v]) || "bg-muted-foreground";

const noteLabels = Object.fromEntries(NOTE_TYPES.map((t) => [t.value, t.label]));
const taskLabels = Object.fromEntries(TASK_TYPES.map((t) => [t.value, t.label]));
const dealStageLabels = Object.fromEntries(DEAL_STAGES.map((s) => [s.value, s.label]));

export const noteTypeLabel = (v: string) => noteLabels[v] ?? v;
export const taskTypeLabel = (v: string) => taskLabels[v] ?? v;
export const dealStageLabel = (v: string) => dealStageLabels[v] ?? v;

export const NOTE_TYPE_VALUES = NOTE_TYPES.map((t) => t.value) as readonly string[];
export const TASK_TYPE_VALUES = TASK_TYPES.map((t) => t.value) as readonly string[];
export const TASK_PRIORITY_VALUES = TASK_PRIORITIES.map((t) => t.value) as readonly string[];

/** Dispositions a rep can log for a call (channel='call' manual logs). Classes
 * are literal so Tailwind JIT generates them. */
export const CALL_OUTCOMES = [
  { value: "reached", label: "Reached", cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" },
  { value: "no_answer", label: "No answer", cls: "bg-amber-500/10 text-amber-700 dark:text-amber-400" },
  { value: "voicemail", label: "Left voicemail", cls: "bg-sky-500/10 text-sky-700 dark:text-sky-400" },
  { value: "busy", label: "Busy", cls: "bg-amber-500/10 text-amber-700 dark:text-amber-400" },
  { value: "call_back", label: "Call back", cls: "bg-violet-500/10 text-violet-700 dark:text-violet-400" },
  { value: "wrong_number", label: "Wrong number", cls: "bg-rose-500/10 text-rose-700 dark:text-rose-400" },
  { value: "not_interested", label: "Not interested", cls: "bg-muted text-muted-foreground" },
] as const;
export const CALL_OUTCOME_VALUES = CALL_OUTCOMES.map((o) => o.value) as readonly string[];
export const callOutcomeLabel = (v: string | null | undefined): string =>
  CALL_OUTCOMES.find((o) => o.value === v)?.label ?? (v ?? "");
export const callOutcomeClass = (v: string | null | undefined): string =>
  CALL_OUTCOMES.find((o) => o.value === v)?.cls ?? "bg-muted text-muted-foreground";

/** Typed-complaint taxonomies (§15, §4). value = stored, label = displayed. */
export const COMPLAINT_CATEGORIES = [
  { value: "refund", label: "Refund" },
  { value: "damaged_parcel", label: "Damaged parcel" },
  { value: "missing_item", label: "Missing item" },
  { value: "late_delivery", label: "Late delivery" },
  { value: "product_issue", label: "Product issue" },
  { value: "chargeback", label: "Chargeback" },
  { value: "support_ticket", label: "Support ticket" },
  { value: "other", label: "Other" },
] as const;

export const COMPLAINT_SEVERITIES = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
] as const;

export const COMPLAINT_STATUSES = [
  { value: "open", label: "Open" },
  { value: "resolved", label: "Resolved" },
  { value: "dismissed", label: "Dismissed" },
] as const;

const complaintCategoryLabels = Object.fromEntries(COMPLAINT_CATEGORIES.map((c) => [c.value, c.label]));
const complaintSeverityLabels = Object.fromEntries(COMPLAINT_SEVERITIES.map((s) => [s.value, s.label]));

export const complaintCategoryLabel = (v: string) => complaintCategoryLabels[v] ?? v;
export const complaintSeverityLabel = (v: string) => complaintSeverityLabels[v] ?? v;

export const COMPLAINT_CATEGORY_VALUES = COMPLAINT_CATEGORIES.map((c) => c.value) as readonly string[];
export const COMPLAINT_SEVERITY_VALUES = COMPLAINT_SEVERITIES.map((s) => s.value) as readonly string[];
export const COMPLAINT_STATUS_VALUES = COMPLAINT_STATUSES.map((s) => s.value) as readonly string[];

/** Document types (§18). value = stored, label = displayed. */
export const DOCUMENT_TYPES = [
  { value: "certificate", label: "Certificate" },
  { value: "training_eligibility", label: "Training eligibility" },
  { value: "prescriber", label: "Prescriber" },
  { value: "clinic", label: "Clinic" },
  { value: "distributor_agreement", label: "Distributor agreement" },
  { value: "nda", label: "NDA" },
  { value: "business_plan", label: "Business plan" },
  { value: "registration", label: "Registration" },
  { value: "pricing_agreement", label: "Pricing agreement" },
  { value: "quote", label: "Quote" },
  { value: "other", label: "Other" },
] as const;
export const DOCUMENT_TYPE_VALUES = DOCUMENT_TYPES.map((t) => t.value) as readonly string[];
const documentTypeLabels = Object.fromEntries(DOCUMENT_TYPES.map((t) => [t.value, t.label]));
export const documentTypeLabel = (v: string) => documentTypeLabels[v] ?? v;

/** Account status manual override (§3). "Auto" in the UI clears the override
 * (stored as null) and the computed lifecycle/health is shown instead. */
export const ACCOUNT_STATUSES = [
  "New",
  "Active",
  "VIP",
  "Reactivated",
  "At-Risk",
  "Churned",
] as const;
export const ACCOUNT_STATUS_VALUES = ACCOUNT_STATUSES as readonly string[];
