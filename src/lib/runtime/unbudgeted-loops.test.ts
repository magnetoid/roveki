import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { deadline, deadlineWithReserve } from "./deadline";

/**
 * EVERY UNBOUNDED LOOP THAT DOES I/O IS A DECISION ON RECORD.
 *
 * The August 2026 outage was one such loop: an integrity sweep that lists every
 * order in the store, on a store where that cannot finish inside the function's
 * time limit. It ran every night, consumed the whole 300 seconds, was killed
 * mid-listing, and took the recompute behind it down with it. For a week.
 *
 * A platform kill raises nothing catchable, so there is no error to find and no
 * catch block to improve. The only defence is knowing, in advance, which loops
 * can run longer than the function is allowed to live.
 *
 * The review that prompted this named TWO such loops. Enumerating them
 * mechanically found NINE — and the first version of the scan below missed both
 * of the two that were already known, because its matcher wanted `await
 * something Fetch(` and the real calls were `omnisendFetch<Resp>(` (a generic
 * between the name and the paren) and a drizzle query builder. A scan that finds
 * some of a class and reports all-clear is worse than no scan; it is the same
 * failure as a PII check whose regex parsed as `notifySaf` + an optional `e`.
 *
 * So this test does not try to be clever about which loops are dangerous. It
 * finds every unbounded loop containing an `await`, and requires each one to be
 * either clock-aware or listed below with a reason. Adding a new one fails the
 * build until somebody writes down which it is.
 */

const LIB = join(process.cwd(), "src/lib");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/**
 * ONE reader, so line numbers mean the same thing everywhere in this file.
 *
 * The scanner numbers loops against comment-stripped source; the honesty test
 * below re-opened the file RAW and indexed it with those numbers, which do not
 * line up. Two readers of the same file is the same drift that put a broken
 * copy of an expression in one route and a working one in another.
 */
function readLines(file: string): string[] {
  return readFileSync(file, "utf8")
    .replace(/^\s*\/\/.*$/gm, "")
    .split("\n");
}

/**
 * The line where the function enclosing `start` begins, or -1.
 *
 * Needed because "is this loop budgeted?" is a question about the loop's own
 * function, and nothing else. See `scopeOf`.
 */
const FN_START = /^(?:export\s+)?(?:async\s+)?function\*?\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*=\s*(?:async\s*)?\(|^\s{0,2}(?:private\s+|public\s+|protected\s+)?(?:async\s+)?(\w+)\s*\([^)]*\)\s*[:{]/;
function enclosingFnStart(lines: string[], start: number): number {
  for (let j = start; j >= 0; j--) if (FN_START.test(lines[j])) return j;
  return -1;
}

/**
 * The text a clock must appear in for this loop to count as budgeted: the
 * ENCLOSING FUNCTION, brace-matched.
 *
 * This was `lines.slice(i - 80, i + 80)` — a raw window of neighbouring source,
 * which is not a scope at all. Any `Date.now()` within eighty lines counted,
 * including one in a completely different function that happened to sit nearby,
 * so five genuinely unbudgeted WooCommerce pagination loops were scored
 * "clock-aware" and the build reported all-clear. That is the same shape as the
 * blind guards this file exists to prevent, in the guard itself.
 *
 * Falls back to the loop's own body when no enclosing function can be found —
 * narrower than the truth, which fails loudly rather than excusing silently.
 */
function scopeOf(lines: string[], loopLine: number): string {
  const fnStart = enclosingFnStart(lines, loopLine);
  if (fnStart < 0) return bodyOf(lines, loopLine);
  const fnBody = bodyOf(lines, fnStart);
  // A brace-match that never closed (or closed before the loop) is not a scope
  // we can trust; use the loop body rather than a run-on to end of file.
  const endsBefore = fnStart + fnBody.split("\n").length <= loopLine;
  return endsBefore ? bodyOf(lines, loopLine) : fnBody;
}

/** The loop's body, by brace counting — so "does this loop await anything?" is
 * answered from the actual body rather than from a fixed lookahead window. */
function bodyOf(lines: string[], start: number): string {
  let depth = 0;
  let opened = false;
  const out: string[] = [];
  for (let j = start; j < Math.min(lines.length, start + 400); j++) {
    out.push(lines[j]);
    for (const ch of lines[j]) {
      if (ch === "{") {
        depth++;
        opened = true;
      } else if (ch === "}") depth--;
    }
    if (opened && depth <= 0) break;
  }
  return out.join("\n");
}

/**
 * Loops that are bounded by something OTHER than a clock, with the bound named.
 *
 * Keyed by `file:enclosingFunction`. Every entry is re-checked by the honesty
 * test below, so a bound that gets deleted does not leave a permanent excuse
 * behind it.
 */
const BOUNDED_OTHERWISE: Record<string, { by: RegExp; why: string; inFile?: string }> = {
  "automation/engine/interpreter.ts:advanceEnrollment": {
    by: /MAX_HOPS/,
    why: "hop budget — steps.length * 4; a malformed compile throws rather than spinning",
  },
  "observability/server-info.ts:walkStore": {
    by: /WALK_MAX_FILES|WALK_MAX_DIRS/,
    why: "hard caps on BOTH files (5,000) and directories (2,000), because a file-only cap would not bound a tree that is all directories. Hitting either stops the walk and sets `capped`, so the admin page reports '5,000+' instead of holding the render open",
  },
  "cache.ts:bustCache": {
    by: /BUST_MAX_PAGES/,
    why: "page-capped SCAN; stopping early only means entries live out their TTL",
  },
  "cache.ts:cacheInventory": {
    by: /INVENTORY_MAX_PAGES|MAX_PAGES|pages < /,
    why: "page-capped SCAN over a read-only admin view",
  },
  "medusa/sync/shared.ts:paginate": {
    by: /offset < count/,
    why: "bounded by the `count` the Medusa response body reports — unlike WooCommerce's pagination header, no proxy can strip it, so there is no fallback inference to get wrong. The CONSUMERS carry the clock: all three entity passes take a Deadline and break on a page boundary",
  },
  "woo/sync/shared.ts:paginate": {
    by: /totalPages/,
    why: "bounded by the store's own x-wp-totalpages; the CONSUMERS carry the clock, not the generator",
  },
  "omnisend/subscribers.ts:importOmnisendSubscribers": {
    by: /limit: 250/,
    why: "admin-triggered one-off import, not on any cron — no function is racing it",
  },
  "woo/sync/catalog.ts:syncCategories": {
    by: /products\/categories/,
    why: "a store's category tree is tens of rows, one page; it is not a collection that grows with trade",
  },
  "woo/sync/customers.ts:syncCustomers": {
    // Was `by: /if \(!incremental\)|full-scans/` checked in a ±40-line window
    // around the loop. The gate it names lives in runSync, another file now, so
    // the window could never see it — the alternation was being satisfied by the
    // words "full-scans" in a COMMENT next to the loop. The exemption was true,
    // but nothing was checking the thing it claimed.
    inFile: "lib/woo/sync/runner.ts",
    by: /if \(!incremental\)\s*\{[\s\S]{0,160}?syncCustomers\(/,
    why: "FULL syncs only — runSync calls it inside `if (!incremental)`; a full sync is the operation you want run to completion, and the docs point it off-platform at `pnpm backfill`",
  },

  /*
   * The five below were being excused by ACCIDENT until this file's scoping was
   * fixed: a stray `Date.now()` within ±80 raw lines scored them "clock-aware".
   * They turn out to be genuinely bounded — but by facts nobody had written
   * down, and by facts that live in OTHER FILES, which is why `inFile` exists.
   * Their real bounds are now machine-re-checked where they actually are.
   */
  "woo/sync/orders.ts:syncOrders": {
    // The incremental branch DOES run on the schedule, but it is delta-filtered
    // and checkpoints every page (audit W5), so a kill resumes instead of
    // restarting. The full month-windowed branch is the one that could run for
    // hours, and it is the one behind the switch.
    inFile: "app/api/sync/route.ts",
    by: /type === "full" && process\.env\.SYNC_FULL_DISABLED === "1"/,
    why: "a full re-import can be REFUSED by setting SYNC_FULL_DISABLED=1, which is how any host with a request time limit turns it off and pushes the work to `pnpm backfill`. On this host there is no such limit, so the long run is allowed to finish — the server process outlives the request. The incremental branch is modified_after-filtered and checkpointed per page via onProgress, so a kill resumes either way. The refusal also requires WooCommerce to BE configured — when it is not, this loop is never reached at all",
  },
  "woo/sync/contacts.ts:syncContacts": {
    // The bound MOVED when the pipeline stopped naming WooCommerce and started
    // iterating the connector registry: the Woo ingest step now owns it. Same
    // gate, same reason, new address — which is precisely what this test exists
    // to notice.
    inFile: "lib/connectors/connector-defs.ts",
    by: /type === "full" && r\.status === "success"/,
    why: "runs on FULL only — the WooCommerce connector's ingest step gates it explicitly and says so: 'a second Woo pass (heavy), so full only — never the cron tick'",
  },
  "woo/sync/orders.ts:syncOrderDetails": {
    by: /_fields: ORDER_DETAIL_FIELDS/,
    why: "no production caller — invoked only by scripts/backfill-order-details.ts, off-platform, where running to completion is the point (asserted by the no-caller test below)",
  },
};

/** Names a loop as clock-aware. `Date.now()` counts: several predate Deadline. */
const CLOCK = /budgetMs|deadline|Deadline|expired\(\)|remaining\(\)|Date\.now\(\)/;

interface Loop {
  key: string;
  file: string;
  line: number;
  fn: string;
  clockAware: boolean;
  code: string;
}

function findLoops(): Loop[] {
  const loops: Loop[] = [];
  for (const file of walk(LIB)) {
    const lines = readLines(file);
    const rel = file.replace(`${process.cwd()}/src/lib/`, "");
    lines.forEach((line, i) => {
      // Unbounded FORMS only. `for (let i = 0; i < n; i++)` terminates by
      // construction; `for (;;)` and `for (x = 0; ; …)` do not, and both appear
      // in the backup dump — the second of the two loops the review named.
      const unbounded =
        /^\s*(while\s*\(|do\s*\{|for\s+await\s*\()/.test(line) ||
        /^\s*for\s*\([^;]*;\s*;/.test(line);
      if (!unbounded) return;
      const body = bodyOf(lines, i);
      if (!/\bawait\b/.test(body)) return; // no I/O, no way to outlive a function
      let fn = "?";
      for (let j = i; j >= 0; j--) {
        const m = /^(?:export\s+)?(?:async\s+)?function\*?\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*=/.exec(lines[j]);
        if (m) {
          fn = m[1] || m[2];
          break;
        }
      }
      const scope = scopeOf(lines, i);
      loops.push({
        key: `${rel}:${fn}`,
        file: rel,
        line: i + 1,
        fn,
        clockAware: CLOCK.test(scope),
        code: line.trim().slice(0, 60),
      });
    });
  }
  return loops;
}

test("every unbounded loop that does I/O is budgeted, or bounded for a written-down reason", () => {
  const loops = findLoops();

  // A scan that finds nothing passes while checking nothing — and a floor set
  // far below the real count is barely better. This was `>= 12` against a true
  // count of 21, so a matcher could go 43% blind and still report all-clear;
  // that is the same tolerance that let a sibling guard match no call sites at
  // all. Set just under the real count: enough slack for ordinary churn, not
  // enough to hide a broken matcher.
  assert.ok(loops.length >= 19, `expected to find the pagination loops (21 today), found ${loops.length}`);

  const offenders = loops
    .filter((l) => !l.clockAware && !BOUNDED_OTHERWISE[l.key])
    .map((l) => `${l.file}:${l.line} — ${l.fn}()  ${l.code}`);

  assert.deepEqual(
    offenders,
    [],
    "These can run until the platform kills the function, which raises nothing catchable and takes " +
      "everything after them down silently. Give it a Deadline, or add it to BOUNDED_OTHERWISE with its real bound:\n  " +
      offenders.join("\n  "),
  );
});

test("the exemption list is honest — every entry still exists and still has its bound", () => {
  // The failure this prevents: a loop's `MAX_HOPS` cap is refactored away, the
  // exemption stays, and the loop is unbounded AND excused. An excuse that
  // outlives its reason is worse than no check.
  const loops = findLoops();
  const byKey = new Map(loops.map((l) => [l.key, l]));
  const stale: string[] = [];

  for (const [key, { by, inFile }] of Object.entries(BOUNDED_OTHERWISE)) {
    const loop = byKey.get(key);
    if (!loop) {
      stale.push(`${key} — no such loop any more; delete the exemption`);
      continue;
    }
    // A bound that lives in ANOTHER file is checked there, in full. Several real
    // bounds are of this kind — "full syncs are refused on Vercel" is enforced
    // in the route, not next to the loop — and pretending otherwise is how an
    // exemption ends up resting on nothing.
    let scope: string;
    if (inFile) {
      scope = readFileSync(join(process.cwd(), "src", inFile), "utf8");
    } else {
      // The loop's own FUNCTION, not a raw line window. This test had the same
      // ±40-line defect the scanner above had: a bound could be "confirmed" by
      // text belonging to a neighbouring function.
      scope = scopeOf(readLines(join(LIB, loop.file)), loop.line - 1);
    }
    if (!by.test(scope))
      stale.push(`${key} — its stated bound (${by}) is gone from ${inFile ?? loop.file}; it is now unbudgeted`);
  }

  assert.deepEqual(stale, [], `stale exemptions:\n  ${stale.join("\n  ")}`);
});

test("syncOrderDetails really has no production caller — the whole basis of its exemption", () => {
  // Its exemption says "scripts only". If someone wires it into a cron or a
  // route, the exemption silently becomes a lie: an unbudgeted full-history
  // pass, on the platform, ahead of everything else. So assert the claim
  // directly rather than trusting the note.
  const callers: string[] = [];
  for (const file of walk(join(process.cwd(), "src"))) {
    if (file.endsWith("src/lib/woo/sync/orders.ts")) continue; // its own declaration
    if (/syncOrderDetails\s*\(/.test(readFileSync(file, "utf8"))) {
      callers.push(file.replace(`${process.cwd()}/`, ""));
    }
  }
  assert.deepEqual(callers, [], `syncOrderDetails is now called from production code:\n  ${callers.join("\n  ")}`);
});

/* ------------------------------------------------------------------ */
/* The primitive itself                                                */
/* ------------------------------------------------------------------ */

test("no budget means unbounded — manual runs and scripts are not clock-limited", () => {
  const d = deadline(undefined);
  assert.equal(d.unbounded, true);
  assert.equal(d.expired(), false);
  assert.equal(d.remaining(), Number.POSITIVE_INFINITY);
  assert.equal(deadline(null).unbounded, true, "null is absence too");
});

test("ZERO MEANS ZERO — the bug that granted a starved step the largest budget", () => {
  // `budgetMs || DEFAULT` read a deliberate zero as falsy and handed back 45
  // seconds, pushing the function past its ceiling and killing the Google syncs
  // behind it. Zero is an instruction: do the minimum, hand back a cursor.
  const d = deadline(0);
  assert.equal(d.unbounded, false, "zero is a LIMIT, not an absence");
  assert.equal(d.expired(), true);
  assert.equal(d.remaining(), 0);
});

test("NaN fails CLOSED, loudly — it must never be mistaken for unbounded", () => {
  // `undefined - 60_000` is NaN, and NaN compares false against every deadline
  // check ever written, silently inverting "no time left" into "no limit". A
  // stopped step resumes next tick; an unbounded one inside a kill timer froze
  // this pipeline for a week.
  const errors: unknown[][] = [];
  const real = console.error;
  console.error = (...a: unknown[]) => void errors.push(a);
  try {
    const d = deadline(Number.NaN);
    assert.equal(d.unbounded, false);
    assert.equal(d.expired(), true, "fail closed");
  } finally {
    console.error = real;
  }
  assert.equal(errors.length, 1, "and it says so — a bug that degrades quietly is a bug nobody fixes");
});

test("a real budget expires when the clock says so, not before", () => {
  const now = Date.now();
  const d = deadline(50_000, now);
  assert.equal(d.expired(), false);
  assert.ok(d.remaining() > 49_000 && d.remaining() <= 50_000);
  // Backdated start: 50s of budget granted a minute ago is spent.
  assert.equal(deadline(50_000, now - 60_000).expired(), true);
  assert.equal(deadline(50_000, now - 60_000).remaining(), 0, "remaining never goes negative");
});

test("a negative budget is spent, not a rewind", () => {
  assert.equal(deadline(-5_000).expired(), true);
  assert.equal(deadline(-5_000).remaining(), 0);
});

test("a reserve is held back — and holding back more than exists yields zero, not unbounded", () => {
  const now = Date.now();
  assert.ok(deadlineWithReserve(100_000, 60_000, now).remaining() <= 40_000);
  // The starved case. This must NOT come back unbounded: that inversion is
  // exactly how optional work ate the essential work behind it.
  const starved = deadlineWithReserve(10_000, 60_000, now);
  assert.equal(starved.unbounded, false);
  assert.equal(starved.expired(), true);
  // …but an unbudgeted caller still reserves nothing, because nothing is racing it.
  assert.equal(deadlineWithReserve(undefined, 60_000, now).unbounded, true);
});

/* ------------------------------------------------------------------ */
/* Budgets granted inside a cron must know how much time is left       */
/* ------------------------------------------------------------------ */

test("EVERY budget the daily cron grants is bounded by the time remaining", () => {
  // The outage in one sentence: optional work was handed a budget the function
  // no longer had, ran past the limit, and was killed taking the essential work
  // behind it down too.
  //
  // Four of the cron's steps computed `min(constant, msLeft() - reserve)`. Two
  // passed the bare constant — 80s for automations, 80s for campaigns — however
  // much of the 300s the sync had already spent. A scan, because "the next step
  // someone adds will copy the line above it" is how it happened the first time.
  const src = readFileSync(join(process.cwd(), "src/app/api/cron/route.ts"), "utf8").replace(/^\s*\/\/.*$/gm, "");

  // Read the WHOLE expression, balanced, rather than up to the first comma —
  // `Math.max(0, Math.min(X, msLeft() - R))` truncates to "Math.max(0" and every
  // correct grant looks bare. And resolve a bare identifier to its `const`,
  // because two grants legitimately pass a `slice` computed a line earlier.
  // Neither shortcut is a line window: this file spent a release removing those.
  function expressionAt(from: number): string {
    let depth = 0;
    for (let i = from; i < src.length; i++) {
      const ch = src[i];
      if ("([{".includes(ch)) depth++;
      else if (")]}".includes(ch)) {
        if (depth === 0) return src.slice(from, i);
        depth--;
      } else if ((ch === "," || ch === "\n") && depth === 0) return src.slice(from, i);
    }
    return src.slice(from);
  }

  const grants = [...src.matchAll(/budgetMs:\s*/g)].map((m) => expressionAt(m.index + m[0].length).trim());
  assert.ok(grants.length >= 4, `expected the cron's budget grants, found ${grants.length}`);

  const resolve = (g: string): string => {
    if (!/^[A-Za-z_$][\w$]*$/.test(g)) return g;
    const decl = new RegExp(`const\\s+${g}\\s*=\\s*`).exec(src);
    return decl ? expressionAt(decl.index + decl[0].length) : g;
  };

  const bare = grants.filter((g) => !/msLeft\(\)/.test(resolve(g)));
  assert.deepEqual(
    bare,
    [],
    "these grant a fixed budget regardless of how much of the function's time is already spent:\n  " +
      bare.join("\n  "),
  );

  // AND THE FIRST STEP MUST NOT TAKE THE WHOLE FUNCTION.
  //
  // Being msLeft()-aware is necessary but not sufficient. The pipeline's grant
  // was `msLeft() - SYNC_RESERVE_MS` — clock-aware, and still 280 of 300
  // seconds, leaving a 20s tail for fourteen steps whose own nominal budgets sum
  // to 235s. Every one of those steps then computed min(constant, ~0) and got
  // nothing, which is why the campaign-stat and consent refreshes truncated
  // every night. Raising maxDuration alone would have handed step 1 a bigger
  // share of the same squeeze, so the reserve is the part that actually fixes it.
  const pipelineGrant = grants.find((g) => /PIPELINE|runPipeline/.test(g)) ??
    grants.find((g) => /SYNC_RESERVE_MS/.test(g) && !/Math\.min/.test(g));
  assert.ok(pipelineGrant, "could not find the pipeline's budget grant — re-anchor this assertion");
  assert.match(
    pipelineGrant,
    /PIPELINE_RESERVE_MS/,
    `the pipeline must hold back a share for the ${'steps'} behind it, not just respect the clock: ${pipelineGrant}`,
  );
});

test("the daily cron asks for the time the platform actually allows", () => {
  // /api/pipeline, /api/recompute and both segment routes have long declared 800,
  // so the plan permits it — while /api/cron, which does strictly more work than
  // any of them, asked for 300 and used 255 of it. A ceiling below what siblings
  // already use is not a safety margin, it is an oversight.
  const cron = readFileSync(join(process.cwd(), "src/app/api/cron/route.ts"), "utf8");
  const m = /export const maxDuration = (\d+)/.exec(cron);
  assert.ok(m, "the daily cron must declare a maxDuration");
  const declared = Number(m[1]);

  const peers = ["src/app/api/pipeline/route.ts", "src/app/api/recompute/route.ts"]
    .map((f) => Number(/export const maxDuration = (\d+)/.exec(readFileSync(join(process.cwd(), f), "utf8"))?.[1] ?? 0))
    .filter(Boolean);
  assert.ok(peers.length >= 2, "peer routes moved — re-anchor this test");
  assert.ok(
    declared >= Math.max(...peers),
    `the daily cron asks for ${declared}s while peer routes already use ${Math.max(...peers)}s`,
  );
});
