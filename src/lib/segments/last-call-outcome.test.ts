import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import type { SegmentCriteria } from "./types";

/**
 * Segment on the disposition of someone's most recent logged call.
 *
 * Requested by a live user (feedback #22): the team logs an outcome on every
 * call and had no way to act on it in bulk — "everyone whose last call was a
 * voicemail" is the list a rep works from, and it was unbuildable.
 *
 * Three things here are easy to get wrong, so each has a test:
 *   - LAST call, not "any call". Someone reached on Tuesday after a voicemail on
 *     Monday is no longer a voicemail to chase.
 *   - A logged call is not the same row as a Twilio leg. Both are channel='call';
 *     only the logged one carries an outcome.
 *   - A contact nobody has called must match NEITHER "is X" nor "is not X". If
 *     "is not voicemail" swept in every never-called contact, the call list would
 *     be the whole address book.
 */
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let evaluate: typeof import("./evaluate");

const outcomeIs = (v: string): SegmentCriteria => ({
  match: "all",
  conditions: [{ field: "lastCallOutcome", op: "eq", value: v }],
});
const outcomeIsNot = (v: string): SegmentCriteria => ({
  match: "all",
  conditions: [{ field: "lastCallOutcome", op: "ne", value: v }],
});

before(async () => {
  ({ pg } = await installTestDb());
  evaluate = await import("./evaluate");
});
after(teardownTestDb);

beforeEach(async () => {
  await resetTestDb();
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, total_spent) VALUES
       ('vm@x.com', 0), ('reached@x.com', 0), ('never@x.com', 0), ('twilio@x.com', 0)`,
  );
});

/** A logged call: channel='call', outbound, with a disposition. */
async function logCall(key: string, outcome: string | null, daysAgo: number) {
  await pg.query(
    `INSERT INTO messages (customer_key, channel, direction, body, outcome, created_at)
     VALUES ($1, 'call', 'out', 'note', $2, now() - make_interval(days => $3))`,
    [key, outcome, daysAgo],
  );
}

test("matches on the LAST call, not any call in history", async () => {
  await logCall("reached@x.com", "voicemail", 5);
  await logCall("reached@x.com", "reached", 1); // later — this is the verdict now
  await logCall("vm@x.com", "reached", 5);
  await logCall("vm@x.com", "voicemail", 1);

  assert.deepEqual(await evaluate.matchingKeys(outcomeIs("voicemail")), ["vm@x.com"]);
  assert.deepEqual(await evaluate.matchingKeys(outcomeIs("reached")), ["reached@x.com"]);
});

test("a contact nobody has called matches neither is nor is-not", async () => {
  // The one that would quietly ruin the feature: an "is not voicemail" segment
  // that returns the entire contact list is worse than no segment at all.
  await logCall("vm@x.com", "voicemail", 1);

  assert.ok(!(await evaluate.matchingKeys(outcomeIs("voicemail"))).includes("never@x.com"));
  const notVm = await evaluate.matchingKeys(outcomeIsNot("voicemail"));
  assert.ok(!notVm.includes("never@x.com"), "never-called contacts must not fall into is-not");
  assert.deepEqual(notVm, [], "nobody else has a logged call, so is-not is empty here");
});

test("is-not returns contacts who WERE called, just not with that outcome", async () => {
  await logCall("vm@x.com", "voicemail", 1);
  await logCall("reached@x.com", "reached", 1);
  assert.deepEqual(await evaluate.matchingKeys(outcomeIsNot("voicemail")), ["reached@x.com"]);
});

test("a Twilio call leg with no disposition is not a logged call", async () => {
  // Real calls land in `messages` with channel='call' and no outcome. Treating
  // one as "the last call" would show a blank verdict and, worse, hide the real
  // dispositioned call underneath it.
  await logCall("twilio@x.com", null, 1); // the raw leg, most recent
  await logCall("twilio@x.com", "voicemail", 3); // the logged call, older

  assert.deepEqual(
    await evaluate.matchingKeys(outcomeIs("voicemail")),
    ["twilio@x.com"],
    "the undispositioned leg must not mask the logged outcome beneath it",
  );
});

test("the description says what the negative form actually does", async () => {
  const { describeCriteria } = await import("./describe");
  const text = describeCriteria(outcomeIsNot("voicemail"));
  assert.match(text, /Left voicemail/, "uses the human label, not the raw value");
  assert.match(text, /been called/i, "spells out that it excludes the never-called");
});
