import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * ERASING A CUSTOMER ERASES THEM FROM JANUS'S RECORDS TOO.
 *
 * Janus's activity log and its proposals are a second place a customer's data
 * lands: a proposed message has their address and words written to them; a
 * bulk proposal lists many customers' addresses inside its payload with no
 * `customer_key` on the row at all. The schema-driven erasure test only sees a
 * `customer_key` column, so the bulk case would slip past it — it is pinned here.
 *
 * And the other half of the rule this codebase keeps: export ⊇ erasure. What is
 * deleted on request must first be disclosable on request.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let gdpr: typeof import("@/lib/compliance/gdpr");

const ANA = "ana@example.com";
const BEN = "ben@example.com";

before(async () => {
  ({ pg } = await installTestDb());
  gdpr = await import("@/lib/compliance/gdpr");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await pg.query(`INSERT INTO customer_metrics (customer_key, email) VALUES ($1, $1), ($2, $2)`, [ANA, BEN]);
  await pg.query(
    `INSERT INTO agent_proposals (tool, title, payload, reason, status, customer_key, expires_at) VALUES
       ('send_message', 'Send an email to ana@example.com', '{"customerKey":"ana@example.com","channel":"email","body":"Hi Ana"}', 'Lapsed.', 'pending', $1, now() + interval '14 days'),
       ('bulk_add_tag', 'Tag 2 customers as "spring"', '{"customerKeys":["ana@example.com","ben@example.com"],"tag":"spring"}', null, 'pending', null, now() + interval '14 days'),
       ('send_message', 'Send an email to ben@example.com', '{"customerKey":"ben@example.com","channel":"email","body":"Hi Ben"}', null, 'pending', $2, now() + interval '14 days')`,
    [ANA, BEN],
  );
  await pg.query(
    `INSERT INTO agent_activity (tool, risk, outcome, summary, args, customer_key) VALUES
       ('get_customer', 'read', 'ok', 'Read the snapshot for ana@example.com', '{"customerKey":"ana@example.com"}', $1),
       ('bulk_add_tag', 'risky', 'proposed', 'Tag 2 customers as "spring"', '{"customerKeys":["ana@example.com","ben@example.com"],"tag":"spring"}', null),
       ('get_customer', 'read', 'ok', 'Read the snapshot for ben@example.com', '{"customerKey":"ben@example.com"}', $2),
       ('overview_stats', 'read', 'ok', 'Read the headline numbers', '{}', null)`,
    [ANA, BEN],
  );
});

test("an export discloses what Janus recorded about the person", async () => {
  const bundle = (await gdpr.gdprExport(ANA)) as { janusProposals?: unknown[]; janusActivity?: unknown[] };
  assert.equal(bundle.janusProposals?.length, 2, "the proposal to them, and the bulk proposal that lists them");
  assert.equal(bundle.janusActivity?.length, 2);
  assert.ok(!JSON.stringify(bundle.janusProposals).includes("Hi Ben"), "another customer's proposal was disclosed");
});

test("erasure removes every Janus record that names the person, and only those", async () => {
  await gdpr.gdprDelete(ANA);
  const left = async (table: string) => JSON.stringify((await pg.query(`select * from ${table}`)).rows);
  assert.ok(!(await left("agent_proposals")).includes(ANA), "the erased customer is still named in a proposal");
  assert.ok(!(await left("agent_activity")).includes(ANA), "the erased customer is still named in the activity log");
  // Ben's own records, and records about nobody, are untouched.
  assert.equal((await pg.query(`select 1 from agent_proposals where customer_key = $1`, [BEN])).rows.length, 1);
  assert.equal((await pg.query(`select 1 from agent_activity`)).rows.length, 2, "expected Ben's row and the headline-numbers row to remain");
});

test("an address that merely contains the erased one is left alone", async () => {
  await pg.query(`INSERT INTO customer_metrics (customer_key, email) VALUES ('diana@example.com', 'diana@example.com')`);
  await pg.query(
    `INSERT INTO agent_activity (tool, risk, outcome, summary, args, customer_key)
     VALUES ('bulk_add_tag', 'risky', 'proposed', 'Tag 2 customers', '{"customerKeys":["diana@example.com","ben@example.com"]}', null)`,
  );
  await gdpr.gdprDelete(ANA);
  // "diana@example.com" contains "ana@example.com" as a substring.
  const { rows } = await pg.query(`select 1 from agent_activity where args::text like '%diana@example.com%'`);
  assert.equal(rows.length, 1, "erasing ana@ also deleted a record about diana@");
});

test("Janus's records do not accumulate for ever", async () => {
  const retention = await import("./retention");
  // Everything seeded above is new. Age one of each kind past the limit.
  await pg.query(`update agent_activity set at = now() - interval '200 days' where tool = 'overview_stats'`);
  await pg.query(`update agent_proposals set status = 'rejected', decided_at = now() - interval '200 days', created_at = now() - interval '200 days' where customer_key = $1`, [BEN]);
  await pg.query(`update agent_proposals set created_at = now() - interval '200 days' where customer_key = $1`, [ANA]); // old but still PENDING
  await pg.query(`insert into agent_runs (routine, trigger, status, started_at) values ('morning-review', 'schedule', 'started', now() - interval '200 days'), ('morning-review', 'schedule', 'started', now())`);
  const purged = await retention.purgeOldJanusRecords();
  assert.deepEqual(purged, { activity: 1, proposals: 1, runs: 1 });
  assert.equal((await pg.query(`select 1 from agent_activity`)).rows.length, 3);
  // A pending proposal is never purged by age: expiry is what retires it.
  assert.equal((await pg.query(`select 1 from agent_proposals where customer_key = $1`, [ANA])).rows.length, 1);
  assert.equal((await pg.query(`select 1 from agent_runs`)).rows.length, 1);
});
