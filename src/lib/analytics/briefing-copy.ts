/**
 * The Briefing headline — the sentence at the top of the home page.
 *
 * Deterministic by design. ADR 0016 says a narrated number is one the SQL
 * computed and the model only reads aloud; this page puts the narration FIRST,
 * above every chart, so it must not depend on an AI call at all — the model is
 * optional (charter: external-dependency features are graceful-off) and the
 * headline is not. Everything here is arithmetic on numbers the caller already
 * queried, which also makes it testable without a database.
 *
 * Pure module: no imports, no I/O.
 */

/** Below this, a change is noise and the copy says "flat" rather than inventing
 *  significance for a rounding artefact. */
const FLAT_BAND_PCT = 1;

export interface HeadlineInput {
  revenueCurrent: number;
  revenuePrior: number;
  /** Orders placed by customers who had ordered before, this window. */
  returningOrders: number;
  /** Orders placed by first-time customers, this window. */
  newOrders: number;
  newCustomersCurrent: number;
  newCustomersPrior: number;
  /** Length of the comparison window, for "on the prior 90 days". */
  windowDays: number;
}

export interface Headline {
  /** "up" / "down" / "flat" — drives both the wording and the colour. */
  direction: "up" | "down" | "flat";
  /** Signed percentage, one decimal. Null when there is no prior to compare to. */
  pct: number | null;
  /** "up 12.4%" — the phrase, already worded for the direction. */
  movePhrase: string;
  windowDays: number;
  /** "carried by returning customers", or null when the split is even. */
  carriedBy: string | null;
  /** The second sentence: what new-customer acquisition did. */
  acquisition: string;
  /** The supporting paragraph. */
  support: string;
}

/** One-decimal percentage change; null when the prior window was empty (a
 *  divide by zero is not "infinite growth", it is "no basis for comparison"). */
export function pctChange(current: number, prior: number): number | null {
  if (!prior) return null;
  return Math.round(((current - prior) / prior) * 1000) / 10;
}

function direction(pct: number | null): "up" | "down" | "flat" {
  if (pct == null || Math.abs(pct) < FLAT_BAND_PCT) return "flat";
  return pct > 0 ? "up" : "down";
}

/** "12.4%" — sign is carried by the surrounding word ("up"/"down"), not repeated. */
const abs = (pct: number) => `${Math.abs(pct)}%`;

const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

export function briefingHeadline(i: HeadlineInput): Headline {
  const pct = pctChange(i.revenueCurrent, i.revenuePrior);
  const dir = direction(pct);

  const movePhrase =
    pct == null
      ? "has no prior period to compare against"
      : dir === "flat"
        ? "is flat"
        : `is ${dir} ${abs(pct)}`;

  // Which side of the base carried the period. Only claimed when one side
  // actually dominates — a 52/48 split is not a story.
  const totalOrders = i.returningOrders + i.newOrders;
  const returningShare = share(i.returningOrders, totalOrders);
  const carriedBy =
    totalOrders === 0 || dir === "flat"
      ? null
      : returningShare >= 60
        ? "carried by returning customers"
        : returningShare <= 40
          ? "carried by new customers"
          : null;

  const acqPct = pctChange(i.newCustomersCurrent, i.newCustomersPrior);
  const acqDir = direction(acqPct);
  const acquisition =
    acqPct == null
      ? "There is no prior period to judge new-customer acquisition against."
      : acqDir === "flat"
        ? "New-customer orders are flat."
        : `New-customer orders are ${acqDir} ${abs(acqPct)}.`;

  // The because-clause: the split in plain numbers, then what it implies.
  const parts: string[] = [];
  if (totalOrders > 0) {
    parts.push(
      `Returning customers placed ${i.returningOrders.toLocaleString()} of ${totalOrders.toLocaleString()} orders (${returningShare}%).`,
    );
  }
  if (acqDir === "flat" && returningShare >= 60) {
    parts.push("Acquisition has not moved, so growth currently rests on the reorder base — which is where today's queue points.");
  } else if (acqDir === "down" && returningShare >= 60) {
    parts.push("Acquisition is falling while the reorder base holds the period up, so the queue below is doing the work.");
  } else if (acqDir === "up") {
    parts.push("Acquisition is contributing, so the base is widening rather than just repeating.");
  }

  return {
    direction: dir,
    pct,
    movePhrase,
    windowDays: i.windowDays,
    carriedBy,
    acquisition,
    support: parts.join(" "),
  };
}
