// → src/lib/messaging/imap-fairness.test.ts (audit E7, v0.5.123)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * REGRESSION (audit E7): private mailboxes were polled in a fixed order with no
 * time budget — when early mailboxes were slow, the SAME later mailboxes were
 * cut off by the cron's 120s ceiling on every tick, i.e. permanently starved.
 * Fairness now comes from two halves pinned here:
 *  - listActiveImapConfigs orders by least-recently-polled (NULLS FIRST), so
 *    whoever was missed last tick goes first on the next;
 *  - pollAllMailboxes defers (not errors) mailboxes past its budget WITHOUT
 *    stamping lastPolledAt, so deferral itself re-queues them at the front.
 */

process.env.AUTH_SECRET ??= "test-secret-test-secret-test-secret!";

let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let accounts: typeof import("@/lib/email/accounts");
let imap: typeof import("@/lib/messaging/imap");
let crypto: typeof import("@/lib/crypto");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  crypto = await import("@/lib/crypto");
  accounts = await import("@/lib/email/accounts");
  imap = await import("@/lib/messaging/imap");
});
after(teardownTestDb);
beforeEach(resetTestDb);

async function seedMailbox(label: string, lastPolledAt: Date | null) {
  const enc = crypto.encryptSecret("pw");
  const [row] = await db
    .insert(schema.emailAccounts)
    .values({
      label,
      imapHost: "127.0.0.1",
      imapPort: 2, // nothing listens here — any real connect attempt fails fast
      imapUser: label,
      imapPasswordEnc: enc,
      smtpHost: "127.0.0.1",
      smtpUser: label,
      smtpPasswordEnc: enc,
      lastPolledAt,
    })
    .returning({ id: schema.emailAccounts.id });
  return row.id;
}

test("mailboxes are polled least-recently-polled first, new ones immediately", async () => {
  await seedMailbox("polled-recently", new Date("2026-07-23T10:00:00Z"));
  await seedMailbox("never-polled", null);
  await seedMailbox("polled-long-ago", new Date("2026-07-23T08:00:00Z"));
  const order = (await accounts.listActiveImapConfigs()).map((c) => c.label);
  assert.deepEqual(order, ["never-polled", "polled-long-ago", "polled-recently"]);
});

test("an exhausted budget defers remaining mailboxes without erroring or stamping them", async () => {
  const t1 = new Date("2026-07-23T08:00:00Z");
  const t2 = new Date("2026-07-23T10:00:00Z");
  await seedMailbox("a", t1);
  await seedMailbox("b", t2);
  // Budget already spent at entry: every mailbox must be deferred BEFORE any
  // connection attempt (host 127.0.0.1:2 would error, not hang, if contacted).
  const res = await imap.pollAllMailboxes({ budgetMs: 0 });
  assert.equal(res.skipped, undefined);
  assert.equal(res.mailboxes, 0);
  assert.equal(res.errors, 0);
  assert.equal(res.deferred, 2);
  // Deferral must NOT look like an attempt — lastPolledAt/lastError untouched,
  // so the deferred mailboxes keep their place at the front of the next tick.
  const rows = await db.select().from(schema.emailAccounts);
  const byLabel = new Map(rows.map((r) => [r.label, r]));
  assert.equal(byLabel.get("a")!.lastPolledAt?.getTime(), t1.getTime());
  assert.equal(byLabel.get("b")!.lastPolledAt?.getTime(), t2.getTime());
  assert.equal(byLabel.get("a")!.lastError, null);
});
