import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * The daily digest tells the truth about its own numbers.
 *
 * The reorder count in that email comes straight from `customer_metrics`, which
 * only exists because the nightly pipeline rebuilt it. For seven days in August
 * 2026 that pipeline was dead and the digest went out every single morning with
 * a confident figure in it. Reps chased a week-old list; nothing in the email
 * gave them any way to know.
 *
 * An email that is wrong and silent is worse than one that admits it, so the
 * digest now carries a warning line when the figures behind it are stale — and,
 * critically, carries NOTHING when they are fine. A banner that is always there
 * is read by nobody, which is the same as not having one.
 */

let notifications: typeof import("./notifications");
let getClient: typeof import("@/db").getClient;

const DAY = 86_400_000;

async function seedMetrics(agoMs: number): Promise<void> {
  await getClient().query(
    `INSERT INTO customer_metrics (customer_key, source, computed_at) VALUES ('digest@example.com', 'woo', $1::timestamptz)
       ON CONFLICT (customer_key) DO UPDATE SET computed_at = EXCLUDED.computed_at`,
    [new Date(Date.now() - agoMs).toISOString()],
  );
}

before(async () => {
  await installTestDb();
  ({ getClient } = await import("@/db"));
  notifications = await import("./notifications");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("a healthy morning adds nothing at all", async () => {
  await seedMetrics(2 * 3_600_000);
  const { ensureJobRows } = await import("@/lib/observability/heartbeat");
  await ensureJobRows();
  await getClient().query(`UPDATE job_heartbeats SET last_success_at = now() - interval '1 minute'`);

  assert.equal(await notifications.digestHealthNote(), "", "no banner when there is nothing to say");
});

test("THE OUTAGE: a week-old rebuild puts a warning at the top of the email", async () => {
  await seedMetrics(7 * DAY);
  const note = await notifications.digestHealthNote();
  assert.match(note, /may be out of date/i);
  assert.match(note, /168 hours ago/, "says how stale, in the email itself");
  assert.match(note, /Reorder counts/, "…and which number in this email to distrust");
});

test("an empty metrics table is reported as never built, not as zero hours old", async () => {
  // derivedDataAgeMs returns Infinity here. `Math.round(Infinity / 3600000)`
  // would render "Infinity hours ago", which reads as a rendering fault rather
  // than as the most broken state the pipeline has.
  const note = await notifications.digestHealthNote();
  assert.match(note, /never been built/);
  assert.doesNotMatch(note, /Infinity|NaN/);
});

test("a stopped cron is reported to the whole team, not only to admins", async () => {
  // An overdue backup or mail poller affects everyone's work. The bell alert
  // goes to admins; this line goes to whoever opens the digest.
  await seedMetrics(60_000);
  const { ensureJobRows } = await import("@/lib/observability/heartbeat");
  await ensureJobRows();
  await getClient().query(`UPDATE job_heartbeats SET last_success_at = now() - interval '1 minute'`);
  await getClient().query(
    `UPDATE job_heartbeats SET last_success_at = now() - interval '3 days' WHERE job = '/api/cron/backup'`,
  );

  const note = await notifications.digestHealthNote();
  assert.match(note, /1 scheduled job has stopped/);
  assert.doesNotMatch(
    note,
    /figures (were last rebuilt|have never been built)/,
    "the figures themselves are current — report the stopped job, don't overstate it",
  );
});

test("the note is HTML-escaped, so it can never inject markup into the email", async () => {
  // The strings it interpolates are internally generated today. That is a
  // property of today's callers, not of this function, and the digest is sent to
  // real inboxes.
  const note = await notifications.digestHealthNote();
  assert.doesNotMatch(note.replace(/<\/?(p|strong)[^>]*>/g, ""), /[<>]/, "no unescaped markup survives");
});
