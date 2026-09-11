import test from "node:test";
import assert from "node:assert/strict";
import {
  healthVerdict,
  humanAge,
  listPhrase,
  rebuildState,
  verdictText,
  windowPhrase,
  type HealthFacts,
  type JobFacts,
} from "./health-copy";

/**
 * The verdict this screen prints is a CLAIM about production, so every test
 * here is really asking one question: can the sentence say something that isn't
 * true? The three ways it used to be able to — naming the wrong job's blast
 * radius, asserting stale figures without checking them, and counting problems
 * differently from the colour it painted — get a test each.
 */

const HOUR_MS = 3_600_000;
const GAP = 26 * HOUR_MS; // MAX_RECOMPUTE_GAP_MS

const job = (over: Partial<JobFacts> = {}): JobFacts => ({
  label: "the nightly pipeline",
  status: "ok",
  overdue: false,
  affects: ["Analytics", "AI Insights", "Store Pulse"],
  ...over,
});

const facts = (over: Partial<HealthFacts> = {}): HealthFacts => ({
  jobs: [job()],
  rebuildAgeMs: 4 * HOUR_MS,
  maxRebuildGapMs: GAP,
  deadLetteredPushes: 0,
  ...over,
});

/* ---------------------------------------------------------------- helpers --- */

test("humanAge speaks in whole units and never says '1 hours'", () => {
  assert.equal(humanAge(42), "42s");
  assert.equal(humanAge(74 * 60), "74 min");
  assert.equal(humanAge(31 * 3600), "31 hours");
  assert.equal(humanAge(3600), "60 min", "minutes hold until 90 of them, so an hour still reads in minutes");
  assert.equal(humanAge(5370), "1 hour", "…and the first hour it does report is singular");
  assert.equal(humanAge(86_400), "24 hours", "hours hold until two days, which is how a missed nightly reads");
  assert.equal(humanAge(86_400 * 3), "3 days");
  // Absence is the caller's to interpret, so it is not dressed up as a number.
  assert.equal(humanAge(Number.POSITIVE_INFINITY), "—");
  assert.equal(humanAge(Number.NaN), "—");
});

test("listPhrase is en-GB: no Oxford comma, and no dangling 'and'", () => {
  assert.equal(listPhrase([]), "");
  assert.equal(listPhrase(["Analytics"]), "Analytics");
  assert.equal(listPhrase(["Analytics", "Store Pulse"]), "Analytics and Store Pulse");
  assert.equal(listPhrase(["A", "B", "C"]), "A, B and C");
  assert.equal(listPhrase(["A", "  ", ""]), "A", "blank entries would render 'A and '");
});

test("windowPhrase names the real constant, not a remembered one", () => {
  assert.equal(windowPhrase(GAP), "26-hour");
  assert.equal(windowPhrase(90 * 60_000), "2-hour");
  assert.equal(windowPhrase(5 * 60_000), "5-minute");
});

test("ABSENCE IS STALE: an empty metrics table is the most broken state, not the freshest", () => {
  assert.equal(rebuildState(4 * HOUR_MS, GAP), "current");
  assert.equal(rebuildState(GAP, GAP), "current", "the boundary is inclusive");
  assert.equal(rebuildState(GAP + 1, GAP), "stale");
  assert.equal(rebuildState(Number.POSITIVE_INFINITY, GAP), "never");
  // A failed read is an admission, never a pass.
  assert.equal(rebuildState(Number.NaN, GAP), "unreadable");
});

/* ---------------------------------------------------------------- verdict --- */

test("a healthy install says so, and says when the figures were rebuilt", () => {
  const v = healthVerdict(facts());
  assert.equal(v.tone, "ok");
  assert.equal(v.problemCount, 0);
  assert.equal(v.pill, "Everything is running");
  assert.equal(
    verdictText(v),
    "Every scheduled job has completed within its schedule. The customer figures were rebuilt 4 hours ago, inside the 26-hour window.",
  );
  assert.deepEqual(v.affected, [], "nothing is broken, so nothing has a blast radius");
});

test("the pill pluralises — the old page literally printed '1 problem(s)'", () => {
  const one = healthVerdict(facts({ jobs: [job({ status: "late", overdue: true })] }));
  assert.equal(one.pill, "1 problem");
  const two = healthVerdict(facts({ jobs: [job({ status: "late", overdue: true })], deadLetteredPushes: 2 }));
  assert.equal(two.pill, "2 problems");
});

test("THE BLAST RADIUS IS THE FAILED JOB'S, not the nightly pipeline's by default", () => {
  // The bug this module replaced: one hardcoded sentence about stale analytics,
  // printed whichever job had actually stopped.
  const v = healthVerdict(
    facts({
      jobs: [
        job(),
        job({ label: "the mail poller", status: "late", overdue: true, affects: ["Conversations"] }),
      ],
    }),
  );
  assert.equal(
    verdictText(v),
    "The mail poller has not completed on schedule. Until it does, Conversations is working from whatever was last recorded. " +
      "The customer figures were rebuilt 4 hours ago, inside the 26-hour window.",
  );
  assert.deepEqual(v.affected, ["Conversations"]);
  assert.ok(!verdictText(v).includes("Analytics"), "a stalled mail poller does not make analytics stale");
});

test("the emphasised fragment is exactly the blast radius", () => {
  const v = healthVerdict(facts({ jobs: [job({ status: "late", overdue: true })] }));
  const strong = v.body.filter((p) => p.strong).map((p) => p.text);
  assert.deepEqual(strong, ["Analytics, AI Insights and Store Pulse"]);
});

test("IT NEVER CLAIMS STALE FIGURES WITHOUT THE REBUILD AGE TO PROVE IT", () => {
  const jobBroken = [job({ status: "failing", overdue: false })];
  const current = healthVerdict(facts({ jobs: jobBroken, rebuildAgeMs: 2 * HOUR_MS }));
  assert.match(current.body.map((p) => p.text).join(""), /rebuilt 2 hours ago, inside the 26-hour window/);
  assert.equal(current.problemCount, 1, "the failing job, and nothing invented about the data");

  const stale = healthVerdict(facts({ jobs: jobBroken, rebuildAgeMs: 31 * HOUR_MS }));
  assert.match(verdictText(stale), /last rebuilt 31 hours ago, past the 26-hour window/);
  assert.equal(stale.problemCount, 2, "the job AND the stale figures");
});

test("stale figures alone are a problem even when every job is green", () => {
  // The self-heal tick can be rebuilding nothing while every cron reports fine.
  const v = healthVerdict(facts({ rebuildAgeMs: 40 * HOUR_MS }));
  assert.equal(v.tone, "risk");
  assert.equal(v.pill, "1 problem");
  assert.match(verdictText(v), /^Every scheduled job has completed within its schedule\./);
});

test("worst first, at most three named, and the rest counted", () => {
  const v = healthVerdict(
    facts({
      jobs: [
        job({ label: "the drive backup", status: "late", overdue: true, affects: ["Drive backups"] }),
        job({ label: "the campaign tick", status: "failing", overdue: false, affects: ["campaign sends"] }),
        job({ label: "the mail poller", status: "never", overdue: true, affects: ["Conversations"] }),
        job({ label: "the task generator", status: "late", overdue: true, affects: ["today's follow-up tasks"] }),
      ],
    }),
  );
  assert.match(
    verdictText(v),
    /^The mail poller, the campaign tick, the drive backup and 1 more have not completed on schedule\./,
  );
  // The fourth job is not named, but its consequence is still declared.
  assert.deepEqual(v.affected, ["Conversations", "campaign sends", "Drive backups", "today's follow-up tasks"]);
});

test("'never completed' is only claimed when none of the named jobs ever has", () => {
  const allNever = healthVerdict(
    facts({ jobs: [job({ status: "never", overdue: true }), job({ label: "the mail poller", status: "never", overdue: true, affects: ["Conversations"] })] }),
  );
  assert.match(verdictText(allNever), /^The nightly pipeline and the mail poller have never completed\./);

  const mixed = healthVerdict(
    facts({ jobs: [job({ status: "never", overdue: true }), job({ label: "the mail poller", status: "late", overdue: true, affects: ["Conversations"] })] }),
  );
  assert.match(mixed.body[0].text, /have not completed on schedule\.$/, "one of them did complete, once");
});

test("A FRESH DEPLOY IS NOT 'everything has completed within its schedule'", () => {
  // Every job exists, none has run, none is overdue yet. The empty-data state.
  const v = healthVerdict(
    facts({
      jobs: [job({ status: "never" }), job({ label: "the mail poller", status: "never", affects: ["Conversations"] })],
      rebuildAgeMs: Number.POSITIVE_INFINITY,
    }),
  );
  assert.equal(
    verdictText(v),
    "Nothing is overdue yet, but no scheduled job has completed even once. The customer figures have never been rebuilt.",
  );
  assert.equal(v.problemCount, 1, "never-built figures count once; jobs inside their grace window do not");
});

test("a partly-run install names how many have never completed", () => {
  const v = healthVerdict(facts({ jobs: [job(), job({ label: "the mail poller", status: "never", affects: ["Conversations"] })] }));
  assert.match(verdictText(v), /^Every job that has run completed within its schedule, and 1 has not completed even once yet\./);
  assert.equal(v.problemCount, 0, "a job inside its grace window is not yet an alarm");
});

test("dead-lettered pushes are counted and named, not just coloured", () => {
  const v = healthVerdict(facts({ deadLetteredPushes: 2 }));
  assert.equal(v.tone, "risk");
  assert.equal(v.pill, "1 problem");
  assert.match(verdictText(v), /2 order pushes have stopped retrying after ten attempts\.$/);

  const one = healthVerdict(facts({ deadLetteredPushes: 1 }));
  assert.match(verdictText(one), /1 order push has stopped retrying after ten attempts\.$/);
});

test("an unreadable heartbeat table says 'cannot tell' rather than 'all good'", () => {
  const v = healthVerdict(facts({ jobs: [] }));
  assert.equal(v.tone, "risk");
  assert.equal(v.pill, "Cannot tell");
  assert.match(verdictText(v), /^No job could be read from the heartbeat table/);
  assert.ok(!verdictText(v).includes("Every scheduled job"), "zero evidence is not a clean bill of health");
});

test("an unreadable rebuild age is an admission, not a verdict", () => {
  const v = healthVerdict(facts({ rebuildAgeMs: Number.NaN }));
  assert.match(verdictText(v), /could not be read, so this screen cannot vouch for them\./);
  assert.equal(v.problemCount, 1);
});

test("the sentence is a sentence: no double spaces, no missing full stops", () => {
  const cases: HealthFacts[] = [
    facts(),
    facts({ jobs: [job({ status: "late", overdue: true })] }),
    facts({ jobs: [] }),
    facts({ rebuildAgeMs: Number.POSITIVE_INFINITY, deadLetteredPushes: 3 }),
  ];
  for (const c of cases) {
    const text = verdictText(healthVerdict(c));
    assert.ok(!text.includes("  "), `double space in: ${text}`);
    assert.ok(text.endsWith("."), `no full stop in: ${text}`);
    assert.equal(text.trim(), text, `stray whitespace in: ${text}`);
  }
});
