import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { currencySymbol } from "@/lib/format";

/**
 * A CHECK THAT CAN NEVER FAIL AND A CHECK THAT CAN NEVER PASS ARE THE SAME BUG.
 *
 * Both are checks that carry no information, and both are worse than having no
 * check at all — one wastes the alarm, the other trains everybody to ignore it.
 * The audit panel had one of each, alongside a third defect of the same family:
 * a figure stated confidently in the wrong currency.
 *
 *  - **Never passes.** Check #14 compared `segments.member_count` — a snapshot
 *    written when the segment was last materialised — against a LIVE
 *    re-evaluation of the criteria. Those agree only in the instant after a
 *    materialise; the next order moves somebody between bands and it goes red.
 *    On a healthy store it read "FAIL, 412 vs 380" most of the day, which made
 *    a genuine materialisation fault indistinguishable from the standing alarm.
 *    Checks #1, #3 and #12 died of exactly this earlier the same week.
 *  - **Never fails.** Check #15 asserted no BUYER has a null score. That is
 *    trivially true of a table with no buyers in it — so it passed on the single
 *    state it most needed to catch: a recompute that deleted `customer_metrics`
 *    and failed before rebuilding, i.e. every customer gone.
 *  - **Confidently wrong.** The AI Insights prompt told the model "Revenue and
 *    AOV are in GBP … format money as £", while `storeCurrency()` defaults to
 *    USD and the deterministic fallback beside it formatted correctly. A USD
 *    store's headline read "£12,450" for $12,450.
 */

/** Comments stripped. Prose describing a bug must not be mistaken for the bug —
 * the first version of this file failed because the doc comment above explains
 * the old "are in GBP" prompt, and the scan matched its own explanation. The
 * same false positive that makes the repo's lint rules fire on the WORD "any". */
function code(rel: string): string {
  return readFileSync(join(process.cwd(), rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const AUDIT = code("src/lib/analytics/integrity-checks.ts");
const INSIGHTS = code("src/lib/analytics/insights-ai.ts");

test("the segment check compares like with like, not a snapshot against live data", () => {
  // The specific shape that could never pass: member_count (stored at
  // materialise time) vs count(*) over customer_metrics (evaluated now).
  // Anchored on code, not on a numbered comment. This used to slice to
  // `AUDIT.indexOf("15.")` — but code() strips line comments, so "// 15." is
  // gone, indexOf returns -1, and slice(n, -1) silently runs to the end of the
  // file. The assertions still passed, on a window five times too big. A guard
  // whose scope is wrong by accident is the same species as one whose regex is.
  const from = AUDIT.indexOf("AS checked"); // the first alias in the check's query
  const to = AUDIT.indexOf("buyers: number"); // the start of the next check
  assert.ok(from >= 0 && to > from, "the segment check moved — re-anchor this window");
  const check = AUDIT.slice(from, to);
  assert.ok(
    /segment_members/.test(check),
    "must compare the cached count against the rows actually materialised — the one invariant that is always true",
  );
  assert.ok(
    !/FROM customer_metrics WHERE frequency_band/.test(check),
    "re-evaluating the criteria live re-creates a permanently-red check",
  );
  // Added after an audit found BOTH failure modes in this one check: it named
  // three segment slugs by hand, so deleting any of them (a sales seat can)
  // made it fail for ever on a healthy store; and with every segment empty,
  // 0 === 0 three times reported green while segmentation had never run.
  assert.ok(
    !/slug\s*=\s*'/.test(check),
    "no hardcoded slug — a segment someone deleted must not make this check permanently red",
  );
  assert.ok(
    /total_members\s*>\s*0/.test(check),
    "needs a population floor, or an empty segment table passes by having nothing to disagree",
  );
});

test("the null-fields check asserts there is something to check", () => {
  // The floor is the point, exactly as with a scanning guard whose regex matches
  // nothing: "none of them are broken" is not a finding when there are none.
  // The whole check, from its result type through to the add() call. Sliced from
  // BEFORE the type so `buyers: number` is inside the window — the first attempt
  // anchored on `null_spend: number`, which sits after it, and the assertion
  // failed on correct code. A window that excludes what it is looking for is its
  // own small version of a check that can never pass.
  const check = AUDIT.slice(AUDIT.indexOf("buyers: number"), AUDIT.indexOf("const passed"));
  assert.ok(/buyers: number/.test(check), "it must count the buyers…");
  assert.ok(/r\.buyers > 0/.test(check), "…and fail when there are none, rather than reporting all-clear");
});

test("EVERY violation-count check asserts it scanned something", () => {
  // THE CLASS, not the instance. The file's own headline says a check that can
  // never fail and a check that can never pass are the same bug — but only the
  // never-passes half had a class test. The never-fails half was covered by one
  // hand-written assertion about check #15, so the other eight
  // `count(violations) === 0` checks shipped with no floor at all and reported
  // PASS on a database whose analytics tables had just been emptied.
  //
  // Enumerated from the source of truth and iterated, because hand-listing which
  // checks to verify is what produced the gap.
  const calls = [...AUDIT.matchAll(/\badd(Violations)?\(/g)];
  assert.ok(calls.length >= 14, `expected to find the audit checks (15 today), found ${calls.length}`);

  // A bare `r.<field> === 0` as the whole verdict is the shape: zero broken rows
  // out of zero rows looks identical to zero broken rows out of a healthy table.
  const offenders: string[] = [];
  for (const m of AUDIT.matchAll(/\badd\(\s*("[^"]+")\s*,\s*([^,]+?),/g)) {
    const [, name, verdict] = m;
    if (!/===\s*0/.test(verdict)) continue; // not a violation count
    if (/scanned\s*>\s*0|\.buyers\s*>\s*0|length\s*>\s*0/.test(verdict)) continue;
    offenders.push(`${name} — ${verdict.trim()}`);
  }
  assert.deepEqual(
    offenders,
    [],
    "these pass on an empty table. Use addViolations(), or add a population term to the verdict:\n  " +
      offenders.join("\n  "),
  );

  // addViolations is where the floor lives, so it has to actually contain one.
  assert.match(
    AUDIT,
    // NB: not `[^;]*` — the parameter's type annotation contains semicolons, so
    // that version could never match and this assertion failed on correct code.
    /addViolations\s*=[\s\S]{0,300}?r\.scanned\s*>\s*0\s*&&\s*r\.n\s*===\s*0/,
    "addViolations must require a non-empty scanned population",
  );
});

test("no audit check compares a stored snapshot against a live re-evaluation", () => {
  // The class, not the instance. Four checks have now died of this; the fifth
  // should fail the build rather than the dashboard.
  const snapshotVsLive = [...AUDIT.matchAll(/SELECT (member_count|computed_at)[^`]*?FROM (segments|customer_metrics)/g)];
  for (const m of snapshotVsLive) {
    const window = AUDIT.slice(m.index, m.index + 400);
    assert.ok(
      !/count\(\*\)::int FROM customer_metrics WHERE (frequency_band|rfm_segment|reorder_status)/.test(window),
      `a snapshot is being compared to a live re-evaluation again:\n${window.slice(0, 200)}`,
    );
  }
});

test("the AI prompt states the store's real currency, not a hardcoded one", () => {
  assert.ok(!/are in GBP/.test(INSIGHTS), "the currency must come from the store, not from a constant");
  assert.ok(
    /\$\{currency\}/.test(INSIGHTS) && /\$\{symbol\}/.test(INSIGHTS),
    "both the code and the symbol handed to the model must be derived",
  );
  // And it must be a function of currency, or it cannot vary per store.
  assert.match(INSIGHTS, /function systemPrompt\(currency: string\)/);
});

test("currencySymbol returns the symbol people actually recognise", () => {
  assert.equal(currencySymbol("GBP"), "£");
  assert.equal(currencySymbol("USD"), "$");
  assert.equal(currencySymbol("EUR"), "€");
});

test("an unknown currency degrades to its code rather than guessing", () => {
  // "XYZ 1,200" is readable and honest. "£1,200" for dollars is simply wrong,
  // and a symbol that silently defaults to £ is how this bug existed at all.
  assert.equal(currencySymbol("XYZ"), "XYZ");
  // A malformed code must not throw inside a prompt builder on a page render.
  assert.doesNotThrow(() => currencySymbol("not-a-currency"));
  assert.doesNotThrow(() => currencySymbol(""));
});
