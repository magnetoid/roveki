import { appLocale } from "@/lib/format";
/**
 * The Contact-360 brief — the one sentence at the top of /contacts/[key].
 *
 * Deterministic by design, like `analytics/briefing-copy.ts` and
 * `analytics/contacts-copy.ts`: ADR 0016 says a narrated number is one the SQL
 * computed and the page only reads aloud. The 360 opens with an instruction
 * ("call about the refill"), and that instruction must be true whether or not an
 * AI provider is configured — external-dependency features are graceful-off
 * (charter), and the headline of a record page is not an optional feature.
 *
 * The saved AI summary still has its place in the rail. It may ENRICH the page;
 * it may never BE the headline, which is what the old PriorityRail did — with no
 * key configured it printed "No AI recommendation yet" where the next best
 * action should have been.
 *
 * The rule the wording encodes: a clause whose input is missing is OMITTED, not
 * zeroed and not guessed. "0 days past a 0-day cycle" is arithmetic wearing a
 * sentence; saying only what is known, and falling through to "nothing is
 * overdue" when nothing is, is the honest shape.
 *
 * Pure module: no imports, no I/O, no clock, no money formatting (the caller
 * passes dates already formatted, because that needs the store's locale).
 */

/** A product with a cadence of its own that is past its predicted reorder. */
export interface BriefProduct {
  name: string;
  /** Whole days past THIS product's predicted next purchase. */
  daysLate: number | null;
  /** product_view events for this product in the last 7 days. 0 = none seen. */
  viewsLastWeek: number;
}

export interface ContactBriefInput {
  /** What to call the account in prose — the clinic, else the person. */
  name: string;
  /** How many orders exist at all. 0 means there is no history to read. */
  ordersCount: number;
  /** customer_metrics.reorder_status */
  reorderStatus: string | null;
  /** customer_metrics.days_until_due — NEGATIVE means that many days overdue. */
  daysUntilDue: number | null;
  /** customer_metrics.median_interpurchase_days */
  cycleDays: number | null;
  /** customer_metrics.recency_days */
  recencyDays: number | null;
  /** predicted_next_order_at, already formatted by the caller ("14 Sep 2026"). */
  predictedNextLabel: string | null;
  /** The most overdue per-product cadence row, when there is one. */
  overdueProduct: BriefProduct | null;
  /** computeHealth().status — one of the five it can return, never invented. */
  healthStatus: string;
  /** customer_metrics.lifecycle_stage */
  lifecycleStage: string | null;
  /** Refunded / cancelled / failed orders in the last 180 days. */
  issueCount: number;
  /** Logged complaints in the last 180 days. */
  complaintCount: number;
  hasOwner: boolean;
  /** False while the Online store switch is off: orders, cycles and reorders
   *  are not read at all. Defaults to true. */
  storeOn?: boolean;
}

export interface ContactBrief {
  eyebrow: string;
  /** The instruction. Rendered bold — it is what the reader should DO. */
  lead: string;
  /** The evidence behind it. Empty string when there is none worth printing. */
  rest: string;
}

const EYEBROW = "Next best action";

/** Lifecycle stages that mean "this account is going or gone". */
const SLIPPING = new Set(["At-Risk", "Lapsed", "Churned"]);

const n = (v: number) => Math.round(v).toLocaleString(appLocale());

const days = (v: number) => `${n(v)} day${Math.round(v) === 1 ? "" : "s"}`;

/** "twice" reads better than "2 times"; past three, digits are clearer. */
function times(v: number): string {
  if (v === 1) return "once";
  if (v === 2) return "twice";
  return `${n(v)} times`;
}

/** Joins evidence clauses into one sentence: "a, b and c." */
function sentence(clauses: string[]): string {
  const kept = clauses.filter((c) => c.length > 0);
  if (kept.length === 0) return "";
  if (kept.length === 1) return `${kept[0]}.`;
  return `${kept.slice(0, -1).join(", ")} and ${kept[kept.length - 1]}.`;
}

/** A positive number of days overdue, from whichever source has one. */
function overdueDays(i: ContactBriefInput): number | null {
  if (i.overdueProduct?.daysLate != null && i.overdueProduct.daysLate > 0) return i.overdueProduct.daysLate;
  if (i.daysUntilDue != null && i.daysUntilDue < 0) return -i.daysUntilDue;
  return null;
}

/** "21 days past a 41-day cycle" — degrades to whichever half is known. */
function lateClause(late: number | null, cycle: number | null): string {
  if (late == null && cycle == null) return "";
  if (late == null) return `they order about every ${days(cycle as number)}`;
  if (cycle == null) return `${days(late)} past due`;
  return `${days(late)} past a ${n(cycle)}-day cycle`;
}

export function contactBrief(i: ContactBriefInput): ContactBrief {
  // No store behind the record: only what the CRM itself knows — complaints and
  // ownership. Nothing about orders, cycles or reorders is read or implied.
  if (i.storeOn === false) {
    if (i.complaintCount >= 2) {
      return {
        eyebrow: EYEBROW,
        lead: "Recover the relationship before selling again.",
        rest: sentence([`${n(i.complaintCount)} logged complaints in the last six months`]),
      };
    }
    if (!i.hasOwner) {
      return { eyebrow: EYEBROW, lead: "Assign an owner.", rest: sentence(["nobody manages this account"]) };
    }
    return { eyebrow: EYEBROW, lead: `Nothing needs doing — ${i.name} is looked after.`, rest: "" };
  }

  // Nothing has ever been bought. There is no cadence, no cycle and no health
  // worth narrating — say what the page is waiting for instead of inventing a
  // verdict over an empty history.
  if (i.ordersCount <= 0) {
    return {
      eyebrow: EYEBROW,
      lead: "No orders yet.",
      rest: i.hasOwner
        ? "Nothing has been bought under this contact, so there is no cycle to read — the figures below fill in after the first paid order."
        : "Nothing has been bought under this contact, and nobody owns the account — assign an owner if it is worth a first call.",
    };
  }

  const late = overdueDays(i);
  const viewed = i.overdueProduct && i.overdueProduct.viewsLastWeek > 0 ? i.overdueProduct.viewsLastWeek : 0;

  /* 1 — a reorder is late. The most specific, most actionable thing the data
         knows, so it outranks every standing state below it. */
  if (i.reorderStatus === "overdue" || (i.overdueProduct && late != null)) {
    const product = i.overdueProduct?.name;
    return {
      eyebrow: EYEBROW,
      lead: product ? `Call about the ${product} reorder.` : "Call about the reorder.",
      rest: sentence([
        lateClause(late, i.cycleDays),
        viewed > 0 ? `they viewed the product page ${times(viewed)} in the last week` : "",
      ]),
    };
  }

  /* 2 — a VIP is slipping. Health status is one of five computed values; the
         mockup's "Declining" is not one of them and is not printed. */
  if (i.healthStatus === "VIP" && SLIPPING.has(i.lifecycleStage ?? "")) {
    return {
      eyebrow: EYEBROW,
      lead: `Call ${i.name} — a VIP account is slipping.`,
      rest: sentence([
        i.recencyDays != null ? `no order in ${days(i.recencyDays)}` : "",
        i.cycleDays != null ? `against a ${n(i.cycleDays)}-day cycle` : "",
        `lifecycle is ${(i.lifecycleStage ?? "").toLowerCase()}`,
      ]),
    };
  }

  if (SLIPPING.has(i.lifecycleStage ?? "")) {
    return {
      eyebrow: EYEBROW,
      lead: `${i.name} has gone quiet.`,
      rest: sentence([
        i.recencyDays != null ? `no order in ${days(i.recencyDays)}` : "",
        i.cycleDays != null ? `they used to order about every ${days(i.cycleDays)}` : "",
      ]),
    };
  }

  /* 3 — the relationship needs repairing before it needs selling to. */
  if (i.complaintCount >= 2 || i.issueCount >= 3) {
    const parts: string[] = [];
    if (i.complaintCount > 0) parts.push(`${n(i.complaintCount)} logged complaint${i.complaintCount === 1 ? "" : "s"}`);
    if (i.issueCount > 0) parts.push(`${n(i.issueCount)} refunded or cancelled order${i.issueCount === 1 ? "" : "s"}`);
    return {
      eyebrow: EYEBROW,
      lead: "Recover the relationship before selling again.",
      rest: sentence([`${parts.join(" and ")} in the last six months`]),
    };
  }

  /* 4 — nobody owns it, so none of the above would ever be anyone's job. */
  if (!i.hasOwner) {
    return {
      eyebrow: EYEBROW,
      lead: "Assign an owner.",
      rest: sentence([
        "nobody manages this account",
        i.recencyDays != null ? `the last order was ${days(i.recencyDays)} ago` : "",
      ]),
    };
  }

  /* 5 — a reorder is coming. Not late, so it is a nudge rather than a call. */
  if (i.reorderStatus === "due_soon" || i.reorderStatus === "coming_up") {
    return {
      eyebrow: EYEBROW,
      lead: "A reorder is coming up.",
      rest: sentence([
        i.daysUntilDue != null && i.daysUntilDue > 0 ? `due in ${days(i.daysUntilDue)}` : "",
        i.predictedNextLabel ? `predicted ${i.predictedNextLabel}` : "",
        i.cycleDays != null ? `on a ${n(i.cycleDays)}-day cycle` : "",
      ]),
    };
  }

  /* 6 — nothing needs doing, which is itself the answer. */
  return {
    eyebrow: EYEBROW,
    lead: `Nothing is overdue — ${i.name} is on cycle.`,
    rest: sentence([
      i.predictedNextLabel ? `next order predicted ${i.predictedNextLabel}` : "",
      i.cycleDays != null ? `they order about every ${days(i.cycleDays)}` : "",
      i.recencyDays != null && i.cycleDays == null ? `last order ${days(i.recencyDays)} ago` : "",
    ]),
  };
}

/* ------------------------------------------------- spend-by-quarter caption --- */

export interface QuarterPoint {
  /** "Q3 25" */
  label: string;
  /** Ex-VAT spend in the quarter. */
  total: number;
  /** True for the quarter we are inside — its total is not final. */
  inProgress: boolean;
  /** Share of that quarter elapsed, 0..1. 1 for a finished quarter. */
  elapsedShare: number;
}

/** Below this, a move is noise rather than a trend. Matches briefing-copy's
 *  flat band, so "flat" means the same thing on the dashboard and here. */
const FLAT_BAND_PCT = 5;

/**
 * The finding above the quarterly bars — what the reader is meant to SEE.
 *
 * The in-progress quarter is pro-rated by how much of it has elapsed, and the
 * caption says so. Comparing eight weeks of Q3 against thirteen weeks of Q2 and
 * announcing a 40% collapse is the single easiest way for a chart like this to
 * lie, and it lies in the direction that starts phone calls.
 *
 * Returns null when there is nothing honest to say — fewer than two quarters, or
 * no prior spend to compare against.
 */
export function quarterCaption(quarters: QuarterPoint[]): string | null {
  if (quarters.length < 2) return null;
  const cur = quarters[quarters.length - 1];
  const prev = quarters[quarters.length - 2];

  if (prev.total <= 0) {
    if (cur.total <= 0) return null;
    return `Nothing was bought in ${prev.label}.`;
  }

  const share = cur.inProgress ? Math.min(1, Math.max(0.08, cur.elapsedShare)) : 1;
  const projected = cur.total / share;
  const pct = Math.round(((projected - prev.total) / prev.total) * 1000) / 10;
  const flat = Math.abs(pct) < FLAT_BAND_PCT;
  const dir = pct > 0 ? "above" : "below";
  const size = `${Math.abs(pct)}%`;

  if (!cur.inProgress) {
    return flat
      ? `${cur.label} came in level with ${prev.label}.`
      : `${cur.label} was ${size} ${dir} ${prev.label}.`;
  }
  const elapsed = `${Math.round(share * 100)}% of the quarter elapsed`;
  return flat
    ? `${cur.label} is tracking level with ${prev.label}, on ${elapsed}.`
    : `${cur.label} is tracking ${size} ${dir} ${prev.label}, on ${elapsed}.`;
}
