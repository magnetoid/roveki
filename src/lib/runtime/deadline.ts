/**
 * One way to ask "how much time is left?".
 *
 * Budgets in this codebase grew one incident at a time, and by August 2026 there
 * were three spellings of the same idea with three different edge-case
 * behaviours. Two of them were wrong in ways that only show up under load:
 *
 *  - One read `budgetMs || DEFAULT`, so a deliberate **zero** — "you have no
 *    time, do one page and hand back a cursor" — was falsy and became the
 *    default 45 seconds. A step that was being told to stop was granted the
 *    largest budget in the function, past the platform ceiling, killing the
 *    Google syncs behind it.
 *  - Another computed `Math.max(0, budgetMs - RESERVE)` on a possibly-undefined
 *    budget. `undefined - 60000` is **NaN**, and NaN compares false against
 *    every deadline check ever written, silently converting "unbounded" into
 *    "no limit is ever reached".
 *
 * Both are the same mistake the outage was made of: an absent or edge value
 * quietly taking the most permissive meaning available. So this type makes the
 * three cases explicit and impossible to conflate.
 *
 *   const d = deadline(opts.budgetMs);
 *   while (more && !d.expired()) { ... }
 *
 *   deadline(undefined) → unbounded. Manual runs and scripts, never clock-limited.
 *   deadline(0)         → already expired. Zero means zero.
 *   deadline(30_000)    → thirty seconds from now.
 */

export interface Deadline {
  /** Has the budget run out? Always false when unbounded. */
  expired(): boolean;
  /** Milliseconds left; Infinity when unbounded, never negative. */
  remaining(): number;
  /** True when no budget was given — the caller is not clock-limited. */
  readonly unbounded: boolean;
}

/**
 * A deadline `budgetMs` from now.
 *
 * `null`/`undefined` mean unbounded. Anything else is a real limit, **including
 * zero** — a starved step must do the minimum and hand back a cursor, not
 * discover it has been given unlimited time.
 *
 * A NaN budget is a caller bug (almost always arithmetic on an absent value).
 * It is treated as **already expired**, not as unbounded: stopping early is
 * recoverable — every budgeted step in this app resumes on the next tick — while
 * running unbounded inside a function with a kill timer is the failure that
 * froze the pipeline for a week. It is logged loudly, because a bug that
 * degrades silently is a bug nobody fixes.
 */
export function deadline(budgetMs: number | null | undefined, now = Date.now()): Deadline {
  if (budgetMs == null) {
    return {
      unbounded: true,
      expired: () => false,
      remaining: () => Number.POSITIVE_INFINITY,
    };
  }
  if (Number.isNaN(budgetMs)) {
    console.error("[deadline] received NaN as a budget — treating it as expired. This is a caller bug.");
    budgetMs = 0;
  }
  const endsAt = now + Math.max(0, budgetMs);
  return {
    unbounded: false,
    expired: () => Date.now() >= endsAt,
    remaining: () => Math.max(0, endsAt - Date.now()),
  };
}

/**
 * A deadline that keeps `reserveMs` back for whatever runs after this step.
 *
 * The pipeline's own guarantee, generalised. Reserving is what stops optional
 * work eating the essential work behind it — which is the single sentence
 * summary of the outage — and it must survive the unbounded case unchanged: a
 * manual run holds nothing back because nothing is racing a kill timer.
 */
export function deadlineWithReserve(
  budgetMs: number | null | undefined,
  reserveMs: number,
  now = Date.now(),
): Deadline {
  if (budgetMs == null) return deadline(undefined, now);
  return deadline(Math.max(0, budgetMs - reserveMs), now);
}
