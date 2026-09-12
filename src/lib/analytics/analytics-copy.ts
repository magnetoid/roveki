/**
 * The Analytics findings — the computed sentence that opens each section of
 * /analytics, and the captions that tell a reader what to see in each panel.
 *
 * Deterministic by design, exactly like `briefing-copy.ts` next door. ADR 0016
 * says a narrated number is one the SQL produced and the page reads aloud, so
 * none of this may depend on a model call: `ExplainChart` is opt-in and
 * graceful-off, and a section finding must never blank because an AI key is
 * missing. Everything below is arithmetic over numbers the page already
 * queried, which also makes it testable without a database.
 *
 * The one thing this module does NOT do is format money. Currency formatting is
 * a store setting (`storeCurrency()` + the show-pennies preference), so callers
 * pass figures that are already formatted and this module decides only the
 * WORDING around them.
 *
 * Pure module: arithmetic and strings, one import of another pure module.
 */
import { pctChange } from "./briefing-copy";
import { appLocale } from "@/lib/format";

/** Below this, a move is rounding noise and the copy says so rather than
 *  inventing significance for it. Same band as briefing-copy. */
const FLAT_BAND_PCT = 1;

/**
 * A section finding: a bold opening clause and its qualification. `rest` is
 * allowed to be empty — a finding with nothing honest to add says one thing and
 * stops, rather than padding to a second clause.
 */
export interface Finding {
  lead: string;
  rest: string;
}

const n = (v: number) => Math.round(v).toLocaleString(appLocale());
const pc = (ratio: number) => Math.round(ratio * 100);

/** "up 12.4%" / "down 8%" / "flat" — the sign is carried by the word. */
function movePhrase(pct: number): string {
  if (Math.abs(pct) < FLAT_BAND_PCT) return "flat";
  return `${pct > 0 ? "up" : "down"} ${Math.abs(pct)}%`;
}

/** "2025-02" or the chart's short "25-02" → "Feb 25". Anything else is passed
 *  through untouched, so an unexpected label degrades to itself. */
export function monthLabel(ym: string): string {
  const m = /^(\d{2}|\d{4})-(\d{2})$/.exec(ym);
  if (!m) return ym;
  const idx = Number(m[2]) - 1;
  if (idx < 0 || idx > 11) return ym;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${MONTHS[idx]} ${m[1].slice(-2)}`;
}

/* ------------------------------------------------------------------ money --- */

/** Discounts as a whole-tenth percentage of gross. Null when gross is zero —
 *  "0% of nothing" is not a discount rate, it is an absent one. */
export function discountRate(discounts: number, gross: number): number | null {
  if (gross <= 0) return null;
  return Math.round((discounts / gross) * 1000) / 10;
}

export interface MoneyFindingInput {
  net: number;
  /** Prior-window net, or null when no comparison window is selected. */
  netPrior: number | null;
  /** Current net, ALREADY formatted as money by the caller. */
  netLabel: string;
  gross: number;
  discounts: number;
  grossPrior: number | null;
  discountsPrior: number | null;
  /** "the previous period" / "last year" — how the caller is comparing. */
  comparePhrase: string;
}

/**
 * How the discount line moved against the revenue line. Returns null when there
 * is no prior discount figure, which is the caller's signal to fall back to a
 * single-window sentence instead of implying a comparison it cannot make.
 */
function discountRelation(netPct: number, discPct: number | null): string | null {
  if (discPct == null) return null;
  if (discPct > 0 && netPct > 0 && discPct >= netPct * 2) return "but discounts grew twice as fast";
  if (discPct > netPct + FLAT_BAND_PCT) return discPct > 0 ? "but discounts grew faster" : "but discounts fell more slowly";
  if (discPct < netPct - FLAT_BAND_PCT) return discPct < 0 ? "and discounts fell faster" : "and discounts grew more slowly";
  return "and discounts moved with it";
}

/**
 * The Money finding. With no comparison window selected it degrades to a
 * single-window statement rather than inventing a prior period — the same
 * discipline as `briefingHeadline`'s `pct == null` branch.
 */
export function moneyFinding(i: MoneyFindingInput): Finding {
  const rate = discountRate(i.discounts, i.gross);
  const priorRate =
    i.grossPrior == null || i.discountsPrior == null ? null : discountRate(i.discountsPrior, i.grossPrior);

  if (i.gross <= 0 && i.net === 0) {
    return {
      lead: "No paid revenue in this range.",
      rest: "Widen the dates, or check that the last store sync finished.",
    };
  }

  const netPct = i.netPrior == null ? null : pctChange(i.net, i.netPrior);

  if (netPct == null) {
    return {
      lead: `Net revenue is ${i.netLabel}.`,
      rest:
        rate == null
          ? "Choose a comparison in the date picker to see which way it is moving."
          : `Discounts are ${rate}% of gross. Choose a comparison in the date picker to see which way either is moving.`,
    };
  }

  const discPct = i.discountsPrior == null ? null : pctChange(i.discounts, i.discountsPrior);
  const relation = rate != null && priorRate != null ? discountRelation(netPct, discPct) : null;

  if (relation) {
    return {
      lead: `Net revenue is ${movePhrase(netPct)},`,
      rest: `${relation} — ${rate}% of gross, against ${priorRate}% in ${i.comparePhrase}.`,
    };
  }
  return {
    lead: `Net revenue is ${movePhrase(netPct)}.`,
    rest: rate == null ? "" : `Discounts are ${rate}% of gross.`,
  };
}

export interface AssistedCaptionInput {
  assistedPct: number;
  assistedRevenue: number;
  organicRevenue: number;
}

/** What the assisted/organic split bar is showing, in words. */
export function assistedCaption(i: AssistedCaptionInput): string {
  if (i.assistedRevenue + i.organicRevenue <= 0) {
    return "No paid orders in this range, so there is no split to draw.";
  }
  return `${i.assistedPct}% of paid revenue came from an order your team drafted in the CRM; the rest arrived on its own.`;
}

export interface DraftFunnelInput {
  created: number;
  sent: number;
  paid: number;
}

/**
 * The draft funnel's caption. The two drop-offs are named separately because
 * they have different fixes — a draft that is never sent is a sales-process
 * problem, a sent draft that is never paid is a payment-chase problem.
 */
export function draftFunnelCaption(i: DraftFunnelInput): string {
  if (i.created <= 0) return "No order drafts were created in this range.";
  const rate = Math.round((i.paid / i.created) * 100);
  const neverSent = Math.max(0, i.created - i.sent);
  const sentUnpaid = Math.max(0, i.sent - i.paid);
  if (neverSent === 0 && sentUnpaid === 0) return "Every draft created in this range reached payment.";
  const where =
    neverSent > sentUnpaid * 2
      ? `concentrated before send — ${n(neverSent)} never reached the store, ${n(sentUnpaid)} sent but unpaid`
      : sentUnpaid > neverSent * 2
        ? `concentrated after send — ${n(sentUnpaid)} sent but unpaid, ${n(neverSent)} never reached the store`
        : `even across both steps — ${n(neverSent)} never sent, ${n(sentUnpaid)} sent but unpaid`;
  return `${rate}% of drafts reach payment. Loss is ${where}.`;
}

/* ------------------------------------------------ acquisition & retention --- */

export interface AcquisitionFindingInput {
  /** New customers per month, OLDEST FIRST, labels as the chart has them. */
  months: { x: string; y: number }[];
  /** Cohorts OLDEST FIRST with month-3 retention as a ratio (null = too young). */
  cohorts: { label: string; m3: number | null }[];
}

const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

/**
 * The Acquisition & retention finding.
 *
 * Note what it does NOT say: the mockup claimed a year-on-year retention
 * comparison, and `retentionCohorts()` only materialises the last eleven months
 * of cohorts, so there is no twelve-month-back cohort to compare against. The
 * oldest cohort that actually exists is named instead.
 */
export function acquisitionFinding(i: AcquisitionFindingInput): Finding {
  const months = i.months;
  let lead: string;
  if (months.length === 0) {
    lead = "No first-time customers were won in this range.";
  } else if (months.length < 4) {
    const total = months.reduce((a, m) => a + m.y, 0);
    lead = `${n(total)} first-time customers across ${months.length} month${months.length === 1 ? "" : "s"}.`;
  } else {
    const half = Math.floor(months.length / 2);
    const early = mean(months.slice(0, half).map((m) => m.y));
    const late = mean(months.slice(months.length - half).map((m) => m.y));
    const pct = pctChange(late, early);
    const dir = pct == null || Math.abs(pct) < 5 ? "flat" : pct > 0 ? "rising" : "falling";
    lead = `Acquisition has been ${dir} across ${monthLabel(months[0].x)} – ${monthLabel(months[months.length - 1].x)}.`;
  }

  const aged = i.cohorts.filter((c): c is { label: string; m3: number } => c.m3 != null);
  let rest: string;
  if (aged.length === 0) {
    rest = "No cohort is old enough yet for a month-3 retention figure.";
  } else if (aged.length === 1) {
    rest = `Month-3 retention is ${pc(aged[0].m3)}% in the ${monthLabel(aged[0].label)} cohort — the only one old enough to have one.`;
  } else {
    const newest = aged[aged.length - 1];
    const oldest = aged[0];
    const delta = pc(newest.m3) - pc(oldest.m3);
    const word = Math.abs(delta) < FLAT_BAND_PCT ? "holding" : delta > 0 ? "improving" : "slipping";
    rest = `Retention is ${word}: month-3 is ${pc(newest.m3)}% for the ${monthLabel(newest.label)} cohort, against ${pc(oldest.m3)}% for ${monthLabel(oldest.label)}.`;
  }
  return { lead, rest };
}

/* --------------------------------------------------------------- products --- */

export interface ProductFindingRow {
  product: string;
  units: number;
  revenue: number;
  /** Whole-number repeat rate: share of this product's buyers who re-bought it. */
  repeat: number;
}

/**
 * The Products finding.
 *
 * The mockup's sentence was margin-based ("22% margin — the lowest in the top
 * ten"). Margin cannot be computed: `COST_OF_GOODS_ENABLED` is false store-wide
 * and `product_cost` is empty, so every margin would be null. This says the
 * honest thing the same data supports instead — concentration and repeat.
 */
export function productsFinding(rows: ProductFindingRow[]): Finding {
  if (rows.length === 0) return { lead: "No product sold in this range.", rest: "" };
  const top = rows[0];
  const units = rows.reduce((a, r) => a + r.units, 0);
  const revenue = rows.reduce((a, r) => a + r.revenue, 0);
  const revShare = revenue > 0 ? Math.round((top.revenue / revenue) * 100) : 0;
  const unitShare = units > 0 ? Math.round((top.units / units) * 100) : 0;
  const lead = `${top.product} carries ${revShare}% of the top ten's revenue on ${unitShare}% of its units.`;

  const best = rows.reduce((a, b) => (b.repeat > a.repeat ? b : a));
  const rest =
    best.product !== top.product && best.repeat > top.repeat
      ? `${top.repeat}% of its buyers bought it more than once here; ${best.product} is the most re-bought line at ${best.repeat}%.`
      : `${top.repeat}% of its buyers bought it more than once here, the highest repeat rate in the ten.`;
  return { lead, rest };
}

export interface CrossSellCaptionInput {
  pairs: number;
  /** Sum of latent revenue, ALREADY formatted as money. Null when no pair has a
   *  partner price and the estimate cannot be made. */
  latentLabel: string | null;
}

/** What the cross-sell board is offering, and on what basis. */
export function crossSellCaption(i: CrossSellCaptionInput): string {
  if (i.pairs === 0) return "No pair clears the reliability floor yet.";
  const where = `${i.pairs} pair${i.pairs === 1 ? "" : "s"} where anchor-buyers rarely take the partner.`;
  return i.latentLabel
    ? `${where} Latent revenue is an estimate: accounts that hold the anchor but not the partner, at the partner's list price — ${i.latentLabel} across the board.`
    : `${where} No partner has a list price, so latent revenue cannot be estimated.`;
}

/* -------------------------------------------------------------- customers --- */

export interface CustomersFindingInput {
  /** Accounts in the "< 30 days × 10+ orders" band of the RFM grid. */
  cantLose: number;
  /** How many of those carry reorder_status = 'overdue'. */
  drifting: number;
  /** Every banded customer, so an empty base reads as empty rather than as zero. */
  total: number;
}

/** The Customers finding. The drifting clause DROPS when nothing is drifting —
 *  "0 of them are already overdue" is a non-fact dressed as a warning. */
export function customersFinding(i: CustomersFindingInput): Finding {
  if (i.total === 0) {
    return {
      lead: "No customer has been banded yet.",
      rest: "Recency and order counts are filled in by the nightly rebuild once orders have synced.",
    };
  }
  if (i.cantLose === 0) {
    return {
      lead: "No account is both recent and a ten-plus-order buyer.",
      rest: `The grid below places all ${n(i.total)} banded customers, so you can see where the base actually sits.`,
    };
  }
  return {
    lead: `${n(i.cantLose)} account${i.cantLose === 1 ? "" : "s"} ordered inside 30 days and have ten or more paid orders — the band you cannot afford to lose.`,
    rest: i.drifting > 0 ? `${n(i.drifting)} of them are already flagged overdue for a reorder.` : "",
  };
}

export interface RfmCaptionInput {
  /** The "> 90 days × 10+ orders" cell — frequent buyers who have gone quiet. */
  lapsedFrequent: number;
  total: number;
}

/** What to look at in the RFM grid, said out loud rather than left to the eye. */
export function rfmGridCaption(i: RfmCaptionInput): string {
  if (i.total === 0) return "No customer has been banded yet — recency and order counts come from the nightly rebuild.";
  if (i.lapsedFrequent === 0) {
    return "The expensive bottom-right cell is empty: no ten-plus-order account has gone 90 days without buying.";
  }
  return `Bottom-right is the expensive cell: ${n(i.lapsedFrequent)} frequent buyer${
    i.lapsedFrequent === 1 ? "" : "s"
  } who have not ordered in 90 days.`;
}
