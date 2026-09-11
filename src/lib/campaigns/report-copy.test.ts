import test from "node:test";
import assert from "node:assert/strict";
import { abVerdict, clickToOrderGap, skipNote, type AbVerdictInput } from "./report-copy";

const decided: AbVerdictInput = {
  phase: "decided",
  winner: "b",
  winnerMetric: "clicks",
  test: [
    { variant: "a", sent: 22, opens: 14, clicks: 4 },
    { variant: "b", sent: 22, opens: 16, clicks: 8 },
  ],
  releasedCount: 20,
  heldCount: 0,
  decideAtLabel: null,
};

test("a clear winner is narrated as a multiple of the loser's rate", () => {
  const v = abVerdict(decided);
  // 8/22 = 36.4% against 4/22 = 18.2% — exactly 2.0x.
  assert.equal(v.lead, "B's click rate ran 2.0× A's on the 44-recipient test — 36.4% against 18.2%.");
  assert.equal(v.rest, "The remaining 20 recipients were sent B automatically.");
});

test("the metric the engine decided on is the metric the sentence quotes", () => {
  const v = abVerdict({ ...decided, winnerMetric: "opens", winner: "b" });
  // Opens are 16 vs 14 — a 14% gap, outside the flat band but nowhere near 2x.
  assert.match(v.lead, /^B's open rate ran 1\.1× A's/);
});

test("a sub-10% gap is called too close to call rather than dressed up as a win", () => {
  const v = abVerdict({
    ...decided,
    test: [
      { variant: "a", sent: 20, opens: 10, clicks: 5 },
      { variant: "b", sent: 20, opens: 10, clicks: 5 },
    ],
  });
  assert.equal(v.lead, "B and A were too close to call on the 40-recipient test — 25% against 25% clicks.");
});

test("a shut-out names it instead of dividing by a zero rate", () => {
  const v = abVerdict({
    ...decided,
    test: [
      { variant: "a", sent: 20, opens: 8, clicks: 0 },
      { variant: "b", sent: 20, opens: 9, clicks: 3 },
    ],
  });
  assert.equal(v.lead, "B drew 15% clicks on the 40-recipient test where A drew none.");
});

test("two empty cohorts admit the winner came from the tie rule", () => {
  const v = abVerdict({
    ...decided,
    winner: "a",
    test: [
      { variant: "a", sent: 12, opens: 3, clicks: 0 },
      { variant: "b", sent: 12, opens: 4, clicks: 0 },
    ],
  });
  assert.equal(v.lead, "Neither subject drew a single click on the 24-recipient test.");
  assert.match(v.rest ?? "", /^A was picked by the tie rule, not by performance\./);
});

test("while testing the sentence names the clock, not a verdict", () => {
  const v = abVerdict({ ...decided, phase: "testing", winner: undefined, releasedCount: 0, heldCount: 20, decideAtLabel: "14:30, 4 Sep" });
  assert.equal(v.lead, "Still testing — the winner is decided by clicks at 14:30, 4 Sep.");
  assert.equal(v.rest, "20 recipients are held for it.");
});

test("a test with no sends yet says so rather than reporting a 0% winner", () => {
  const v = abVerdict({
    ...decided,
    phase: "testing",
    winner: undefined,
    test: [],
    heldCount: 0,
    releasedCount: 0,
  });
  assert.equal(v.lead, "No test sends yet.");
});

test("the released tail is a running count, singular when it is one recipient", () => {
  const v = abVerdict({ ...decided, releasedCount: 1 });
  assert.equal(v.rest, "The remaining 1 recipient was sent B automatically.");
  assert.equal(abVerdict({ ...decided, releasedCount: 0 }).rest, null);
});

test("skipNote names the dominant reason and stays quiet when nothing was skipped", () => {
  assert.equal(skipNote([]), null);
  assert.equal(skipNote([{ reason: "unsubscribed", n: 4 }]), "all opt-outs");
  assert.equal(
    skipNote([
      { reason: "unsubscribed", n: 9 },
      { reason: "no_recipient", n: 1 },
    ]),
    "mostly opt-outs",
  );
  // A 50/50 split has no dominant reason, so neither is claimed as the cause.
  assert.equal(
    skipNote([
      { reason: "no_recipient", n: 5 },
      { reason: "unsubscribed", n: 5 },
    ]),
    "missing contact details and other reasons",
  );
});

test("the click-to-order gap buckets elapsed time, not calendar dates", () => {
  const click = new Date("2026-09-01T22:00:00Z");
  assert.equal(clickToOrderGap(click, new Date("2026-09-02T01:00:00Z")), "same day");
  assert.equal(clickToOrderGap(click, new Date("2026-09-03T01:00:00Z")), "next day");
  assert.equal(clickToOrderGap(click, new Date("2026-09-05T01:00:00Z")), "3 days later");
  // An unparseable timestamp must not print "NaN days later".
  assert.equal(clickToOrderGap("not-a-date", click), "after the click");
});
