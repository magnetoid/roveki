/**
 * The sentences on a campaign report — the A/B verdict, the skip-reason note
 * and the click→order gap.
 *
 * Deterministic by design, for the same reason as `analytics/briefing-copy.ts`:
 * ADR 0016 says a narrated number is one the SQL computed and the prose only
 * reads aloud. AI features here are graceful-off (charter), and this verdict is
 * not optional — a reader who opens a decided A/B test must be told WHY it was
 * decided whether or not an API key is configured. So it is arithmetic.
 *
 * Pure module: no I/O, no clock, one type-only import (erased at build) so the
 * skip-reason union cannot drift from the schema's.
 *
 * The hardest honesty problem here is the A/B cohort. `decideAbWinners()`
 * stamps the released remainder with `variant = winner`, so the winner's
 * lifetime row is (test cohort + remainder) and its rates are diluted by
 * recipients who never took part in the test. Everything below narrates the
 * TEST COHORT only — the caller passes `campaignEngagement().testVariants`,
 * never `.variants` — because a confident sentence about a conflated rate is
 * worse than the bare numbers it replaced.
 */
import type { CampaignSkipReason } from "./types";
import { appLocale } from "@/lib/format";

/* --------------------------------------------------------------- A/B verdict --- */

export interface AbVariantStat {
  variant: "a" | "b";
  /** Recipients actually sent this subject during the test. */
  sent: number;
  opens: number;
  clicks: number;
}

export interface AbVerdictInput {
  phase: "testing" | "decided" | undefined;
  winner: "a" | "b" | undefined;
  winnerMetric: "opens" | "clicks";
  /** The TEST COHORT per variant — not the lifetime per-variant totals. */
  test: AbVariantStat[];
  /** Recipients sent the winner since the decision. Exact, and deliberately a
   *  running figure: a campaign still draining has more to come. */
  releasedCount: number;
  /** Recipients still waiting on the decision. Non-zero only while testing. */
  heldCount: number;
  /** Caller-formatted decision time ("14:30, 4 Sep"), or null when the campaign
   *  has not started and there is no clock to name yet. */
  decideAtLabel: string | null;
}

/** The verdict, split so it renders through `AnswerLine`: a bold finding, then
 *  the qualification. */
export interface AbVerdict {
  lead: string;
  rest: string | null;
}

/**
 * Under a 10% relative gap the two subjects did the same thing and the decision
 * was a coin-flip the engine had to resolve somehow. Saying "B won" without
 * saying that is how a report teaches a false lesson about subject lines.
 */
const FLAT_BAND = 0.1;

const VARIANT_LABEL: Record<"a" | "b", string> = { a: "A", b: "B" };

/** "click rate" / "open rate" — the metric as the reader sees it in the cells. */
const METRIC_RATE: Record<"opens" | "clicks", string> = { opens: "open rate", clicks: "click rate" };
/** The bare noun, for "decided by clicks". */
const METRIC_NOUN: Record<"opens" | "clicks", string> = { opens: "opens", clicks: "clicks" };

const int = (n: number) => n.toLocaleString(appLocale());

/** One decimal, because a 31.8% vs 31.2% difference is inside the flat band and
 *  rounding both to 32% would make the sentence contradict the cells above it. */
/** Guards sent === 0 the way `rate()` does. decideAbWinners() breaks a tie
 *  toward A, so a winner whose whole test cohort was skipped for consent is
 *  reachable — and 0/0 rendered the literal string "NaN%" on the report. */
const ratePct = (hits: number, sent: number) =>
  `${sent > 0 ? Math.round((hits / sent) * 1000) / 10 : 0}%`;

function pick(test: AbVariantStat[], v: "a" | "b"): AbVariantStat {
  return test.find((t) => t.variant === v) ?? { variant: v, sent: 0, opens: 0, clicks: 0 };
}

export function abVerdict(i: AbVerdictInput): AbVerdict {
  const a = pick(i.test, "a");
  const b = pick(i.test, "b");
  const cohort = a.sent + b.sent;
  const metricRate = METRIC_RATE[i.winnerMetric];
  const metricNoun = METRIC_NOUN[i.winnerMetric];

  // Nothing has gone out yet: a scheduled campaign, or a send that has not
  // reached its first batch. There is no finding to report and inventing one
  // from two empty cohorts would be fabrication.
  if (cohort === 0) {
    return {
      lead: "No test sends yet.",
      rest: `The winner is decided by ${metricNoun} once both subjects have been sent.`,
    };
  }

  if (i.phase !== "decided" || !i.winner) {
    const lead = i.decideAtLabel
      ? `Still testing — the winner is decided by ${metricNoun} at ${i.decideAtLabel}.`
      : `Still testing — the winner is decided by ${metricNoun} once the test window closes.`;
    return {
      lead,
      rest:
        i.heldCount > 0
          ? `${int(i.heldCount)} recipient${i.heldCount === 1 ? " is" : "s are"} held for it.`
          : null,
    };
  }

  const win = pick(i.test, i.winner);
  const lose = pick(i.test, i.winner === "a" ? "b" : "a");
  const W = VARIANT_LABEL[i.winner];
  const L = VARIANT_LABEL[i.winner === "a" ? "b" : "a"];
  const hits = (s: AbVariantStat) => (i.winnerMetric === "clicks" ? s.clicks : s.opens);
  const rate = (s: AbVariantStat) => (s.sent > 0 ? hits(s) / s.sent : 0);
  const wRate = rate(win);
  const lRate = rate(lose);

  // The tail is the same whatever the head says: what happened to everyone who
  // was not in the test. It is a running count while the campaign still drains,
  // so it is worded as what HAS been sent rather than what will be.
  const rest =
    i.releasedCount > 0
      ? `The remaining ${int(i.releasedCount)} recipient${i.releasedCount === 1 ? " was" : "s were"} sent ${W} automatically.`
      : null;

  if (wRate === 0 && lRate === 0) {
    // Both cohorts drew nothing. decideAbWinners() breaks that tie toward A
    // deterministically; pretending the winner earned it would be a lie.
    return {
      lead: `Neither subject drew a single ${metricNoun === "clicks" ? "click" : "open"} on the ${int(cohort)}-recipient test.`,
      rest: [`${W} was picked by the tie rule, not by performance.`, rest].filter(Boolean).join(" "),
    };
  }

  if (lRate === 0) {
    return {
      lead: `${W} drew ${ratePct(hits(win), win.sent)} ${metricNoun} on the ${int(cohort)}-recipient test where ${L} drew none.`,
      rest,
    };
  }

  // Signed on purpose, and tested against its ABSOLUTE value below. The winner
  // was frozen at the decision mark; these counts are all-time, so the loser can
  // overtake afterwards and `gap` goes negative. Comparing the signed value to
  // FLAT_BAND swept that case into "too close to call" — a sentence the two
  // percentages printed beside it plainly contradict.
  const gap = (wRate - lRate) / lRate;

  if (gap < 0) {
    return {
      lead: `${W} won the ${int(cohort)}-recipient test but ${L} has since overtaken it — ${ratePct(hits(win), win.sent)} against ${ratePct(hits(lose), lose.sent)} ${metricNoun}.`,
      rest: [
        i.decideAtLabel
          ? `The winner was decided on the figures at ${i.decideAtLabel}; these are the totals since.`
          : "The winner was decided on the figures at the decision mark; these are the totals since.",
        rest,
      ]
        .filter(Boolean)
        .join(" "),
    };
  }

  if (gap < FLAT_BAND) {
    return {
      lead: `${W} and ${L} were too close to call on the ${int(cohort)}-recipient test — ${ratePct(hits(win), win.sent)} against ${ratePct(hits(lose), lose.sent)} ${metricNoun}.`,
      rest,
    };
  }

  const multiple = Math.round((wRate / lRate) * 10) / 10;
  return {
    lead: `${W}'s ${metricRate} ran ${multiple.toFixed(1)}× ${L}'s on the ${int(cohort)}-recipient test — ${ratePct(hits(win), win.sent)} against ${ratePct(hits(lose), lose.sent)}.`,
    rest,
  };
}

/* ------------------------------------------------------------- skip reasons --- */

/** In-sentence phrasing, lower case and channel-neutral. `SKIP_REASON_LABEL` is
 *  the Title Case pill text and reads wrong mid-clause ("mostly Unsubscribed"). */
const SKIP_PHRASE: Record<CampaignSkipReason, string> = {
  do_not_contact: "do-not-contact flags",
  unsubscribed: "opt-outs",
  no_recipient: "missing contact details",
  canceled: "the cancel",
};

/** Above this share, one reason IS the story and the rest are rounding. */
const DOMINANT_SHARE = 0.6;

/**
 * The note under the Skipped cell: which reason actually drove the number.
 * Returns null when nothing was skipped — an empty note beats today's static
 * "opt-outs & missing details", which was a guess printed as a fact.
 */
export function skipNote(reasons: { reason: CampaignSkipReason; n: number }[]): string | null {
  const total = reasons.reduce((sum, r) => sum + r.n, 0);
  if (total === 0) return null;
  const top = reasons.reduce((best, r) => (r.n > best.n ? r : best));
  const phrase = SKIP_PHRASE[top.reason] ?? top.reason;
  if (reasons.length === 1) return `all ${phrase}`;
  return top.n / total >= DOMINANT_SHARE ? `mostly ${phrase}` : `${phrase} and other reasons`;
}

/* ----------------------------------------------------------- click → order --- */

/**
 * "same day" / "next day" / "3 days later" — how long after the click the order
 * landed.
 *
 * ELAPSED time, not calendar dates. Both timestamps come back from Postgres in
 * UTC while the reader is in store-local time, so a calendar-boundary rule
 * would flip a label on the timezone rather than on anything the customer did.
 * Elapsed hours say the same thing in every timezone.
 */
export function clickToOrderGap(clickedAt: Date | string, orderedAt: Date | string): string {
  const ms = new Date(orderedAt).getTime() - new Date(clickedAt).getTime();
  if (!Number.isFinite(ms)) return "after the click";
  const days = Math.floor(ms / 86_400_000);
  if (days <= 0) return "same day";
  if (days === 1) return "next day";
  return `${days} days later`;
}
