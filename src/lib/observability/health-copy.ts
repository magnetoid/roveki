/**
 * The App-health verdict — the sentence at the top of `/admin/health`.
 *
 * It exists because the sentence it replaces was a lie waiting to happen. The
 * page used to print one hardcoded paragraph whenever anything was wrong:
 * "Something that should have run has not… figures across Analytics, Insights,
 * Store Pulse and the dashboard may be out of date — they are all derived from
 * the nightly rebuild." That text named the nightly pipeline's blast radius no
 * matter which job had actually stopped, so a stalled mail poller was reported
 * as stale analytics, and it hedged with "may be" because nothing in it had
 * checked the rebuild age. It also literally rendered "1 problem(s)".
 *
 * So the copy is computed here instead, per ADR 0016: the wording is arithmetic
 * over facts the caller already queried, never a claim the page invents at
 * render time and never an AI call. Two rules it will not break:
 *
 *  - **It names what is broken.** The job labels and their `affects` lists come
 *    from the registry in `./heartbeat`, so the consequence described is the
 *    consequence of the job that actually failed.
 *  - **It never says figures are stale unless the rebuild age says so.** The
 *    only evidence for that claim is `derivedDataAgeMs()` against
 *    `MAX_RECOMPUTE_GAP_MS`, and both are passed in rather than assumed.
 *
 * Pure module: no imports, no I/O, no clock. Everything is a function of its
 * arguments, which is what makes it testable without a database.
 */

/** The four states `classify()` in ./heartbeat distinguishes. */
export type HealthJobStatus = "ok" | "late" | "failing" | "never";

/** The part of a `JobHealth` this module narrates. */
export interface JobFacts {
  /** `JobSpec.label` — "the nightly pipeline". Lower-case, article-first. */
  label: string;
  status: HealthJobStatus;
  overdue: boolean;
  /** `JobSpec.affects` — what stops being true while this job is down. */
  affects: readonly string[];
}

export interface HealthFacts {
  jobs: readonly JobFacts[];
  /**
   * Milliseconds since `customer_metrics` was rebuilt, straight from
   * `derivedDataAgeMs()`. `Infinity` means the table is empty — absence is
   * STALE, never fresh — and `NaN` means the read itself failed.
   */
  rebuildAgeMs: number;
  /** `MAX_RECOMPUTE_GAP_MS`, passed in so this module needs no imports. */
  maxRebuildGapMs: number;
  /** `woo_push_backlog` rows that have given up (attempts >= 10). */
  deadLetteredPushes: number;
}

/**
 * A sentence fragment, with the emphasis the page should apply to it.
 *
 * The blast radius is the part a reader must not skim past, so it is bold on
 * screen — but WHERE the bold starts and stops is part of the wording, not a
 * decision for the JSX. Returning parts keeps the whole sentence, emphasis
 * included, inside the tested module.
 */
export interface CopyPart {
  text: string;
  strong?: boolean;
}

/** How the derived customer figures are doing. "unreadable" is not "fine". */
export type RebuildState = "current" | "stale" | "never" | "unreadable";

export interface HealthVerdict {
  /** Two tones only: this screen answers yes or no. */
  tone: "ok" | "risk";
  problemCount: number;
  /** "1 problem" / "3 problems" / "Everything is running" / "Cannot tell". */
  pill: string;
  /** The verdict sentence, in order, with the blast radius marked for emphasis. */
  body: CopyPart[];
  /** De-duplicated union of every broken job's `affects`, worst job first. */
  affected: string[];
  rebuild: RebuildState;
}

/**
 * Worst first. "never" leads because a job with no success at all is the most
 * broken state there is — the whole premise of the heartbeat module is that
 * absence must not be excused for lack of a baseline.
 */
const SEVERITY: Record<HealthJobStatus, number> = { never: 0, failing: 1, late: 2, ok: 3 };

/** Jobs named in the sentence before it collapses into "and 2 more". Three is
 *  as many as a reader holds; past that the table below is the better answer. */
const MAX_NAMED = 3;

/**
 * The catch-up rebuild ticks every five minutes (`/api/cron/campaigns`), so a
 * queue older than three of its ticks is not a write that just landed — it is a
 * tick that is not clearing. Stated here, with its reason, rather than guessed
 * at the call site.
 */
export const REBUILD_QUEUE_WARN_MS = 15 * 60_000;

const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * An age a person would say out loud: "42s", "74 min", "31 hours", "3 days".
 *
 * Non-finite returns an em dash rather than "Infinity ago" — the caller decides
 * what absence means, because on this screen it means two different things
 * (never built vs could not be read).
 */
export function humanAge(seconds: number): string {
  if (!Number.isFinite(seconds)) return "—";
  const s = Math.max(0, seconds);
  if (s < 90) return `${Math.round(s)}s`;
  const mins = Math.round(s / 60);
  if (mins < 90) return `${mins} min`;
  const hours = Math.round(s / 3600);
  if (hours < 48) return unit(hours, "hour");
  return unit(Math.round(s / 86400), "day");
}

/** en-GB list, no Oxford comma: "A", "A and B", "A, B and C". */
export function listPhrase(items: readonly string[]): string {
  const list = items.map((s) => s.trim()).filter((s) => s.length > 0);
  if (list.length === 0) return "";
  if (list.length === 1) return list[0];
  return `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}

/** "26-hour" — the window named in the reader's units, from the real constant. */
export function windowPhrase(ms: number): string {
  const hours = Math.round(ms / 3_600_000);
  if (hours >= 1) return `${hours}-hour`;
  return `${Math.max(1, Math.round(ms / 60_000))}-minute`;
}

/**
 * Is the derived data current? `Infinity` (an empty `customer_metrics`) is the
 * most broken state, not the freshest, and `NaN` — the read failed — is an
 * admission rather than a verdict.
 */
export function rebuildState(ageMs: number, maxRebuildGapMs: number): RebuildState {
  if (ageMs === Number.POSITIVE_INFINITY) return "never";
  if (!Number.isFinite(ageMs)) return "unreadable";
  return ageMs <= maxRebuildGapMs ? "current" : "stale";
}

function rebuildSentence(ageMs: number, maxRebuildGapMs: number, state: RebuildState): string {
  const window = windowPhrase(maxRebuildGapMs);
  if (state === "never") return "The customer figures have never been rebuilt.";
  if (state === "unreadable") {
    return "The rebuild time of the customer figures could not be read, so this screen cannot vouch for them.";
  }
  const age = humanAge(ageMs / 1000);
  return state === "stale"
    ? `The customer figures were last rebuilt ${age} ago, past the ${window} window.`
    : `The customer figures were rebuilt ${age} ago, inside the ${window} window.`;
}

const capitalise = (s: string) => (s.length === 0 ? s : s[0].toUpperCase() + s.slice(1));

/**
 * The whole verdict, from facts the page already has in hand.
 *
 * A problem is one of three things, and each is counted once: a job that is
 * overdue or failing, derived figures that are stale (or missing, or
 * unreadable), and order pushes that have given up. The old page counted only
 * the first two while colouring the badge on all three, which is how it came to
 * print "0 problem(s)" in red.
 */
export function healthVerdict(f: HealthFacts): HealthVerdict {
  const rebuild = rebuildState(f.rebuildAgeMs, f.maxRebuildGapMs);
  const dead = Number.isFinite(f.deadLetteredPushes) ? Math.max(0, Math.round(f.deadLetteredPushes)) : 0;
  const rebuildSays = rebuildSentence(f.rebuildAgeMs, f.maxRebuildGapMs, rebuild);
  const deadSays =
    dead > 0
      ? ` ${dead} order push${dead === 1 ? "" : "es"} ${dead === 1 ? "has" : "have"} stopped retrying after ten attempts.`
      : "";

  // No rows at all means the heartbeat table could not be read — `cronHealth()`
  // degrades to an empty list rather than 500-ing the page. Saying "everything
  // is running" on the back of zero evidence is the failure this screen exists
  // to prevent, so it says what it does not know.
  if (f.jobs.length === 0) {
    return {
      tone: "risk",
      problemCount: 0,
      pill: "Cannot tell",
      body: [
        { text: "No job could be read from the heartbeat table, so nothing here can vouch for the scheduled work." },
        { text: ` ${rebuildSays}` },
        ...(deadSays ? [{ text: deadSays }] : []),
      ],
      affected: [],
      rebuild,
    };
  }

  const broken = f.jobs
    .filter((j) => j.overdue || j.status === "failing")
    .sort((a, b) => SEVERITY[a.status] - SEVERITY[b.status]);

  const problemCount = broken.length + (rebuild === "current" ? 0 : 1) + (dead > 0 ? 1 : 0);

  const body: CopyPart[] = [];
  const affected: string[] = [];

  if (broken.length > 0) {
    const named = broken.slice(0, MAX_NAMED).map((j) => j.label);
    const extra = broken.length - named.length;
    if (extra > 0) named.push(`${extra} more`);
    const verb = broken.length === 1 ? "has" : "have";
    // "never completed" is only claimable when EVERY named job has never
    // completed; one that ran and stopped did complete, once.
    const tail = broken.every((j) => j.status === "never") ? "never completed." : "not completed on schedule.";
    body.push({ text: `${capitalise(listPhrase(named))} ${verb} ${tail}` });

    // The union across every broken job, not just the three that got named —
    // hiding the rest's consequences would understate the damage.
    for (const j of broken) for (const a of j.affects) if (!affected.includes(a)) affected.push(a);
    if (affected.length > 0) {
      body.push({ text: ` Until ${broken.length === 1 ? "it does" : "they do"}, ` });
      body.push({ text: listPhrase(affected), strong: true });
      body.push({ text: ` ${affected.length === 1 ? "is" : "are"} working from whatever was last recorded.` });
    }
  } else {
    const neverYet = f.jobs.filter((j) => j.status === "never");
    if (neverYet.length === 0) {
      body.push({ text: "Every scheduled job has completed within its schedule." });
    } else if (neverYet.length === f.jobs.length) {
      // A fresh deploy. Nothing is overdue yet, and claiming every job
      // "completed within its schedule" would be false of all five.
      body.push({ text: "Nothing is overdue yet, but no scheduled job has completed even once." });
    } else {
      body.push({
        text: `Every job that has run completed within its schedule, and ${neverYet.length} ${
          neverYet.length === 1 ? "has" : "have"
        } not completed even once yet.`,
      });
    }
  }

  body.push({ text: ` ${rebuildSays}` });
  if (deadSays) body.push({ text: deadSays });

  return {
    tone: problemCount === 0 ? "ok" : "risk",
    problemCount,
    pill: problemCount === 0 ? "Everything is running" : `${problemCount} problem${problemCount === 1 ? "" : "s"}`,
    body,
    affected,
    rebuild,
  };
}

/** The verdict as one plain string — what a test reads, and what a screen
 *  reader would hear if the emphasis were stripped. */
export function verdictText(v: HealthVerdict): string {
  return v.body.map((p) => p.text).join("");
}
