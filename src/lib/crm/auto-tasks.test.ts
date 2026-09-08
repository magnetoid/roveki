import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * THE WORKLIST MUST BE A LIST SOMEONE CAN FINISH.
 *
 * This job used to skip any customer with an open task of any kind, which meant
 * a task once created excluded that customer forever and the job walked further
 * down the list each night. Production reached 6,206 open tasks with exactly one
 * ever completed. It is now a reconciler: each run makes the open generated
 * tasks equal today's top N, so the set is bounded, stable and idempotent.
 *
 * These tests pin the properties that make that true — bounded size, no churn on
 * re-run, retirement scoped to its own rows, ranking by money at risk, and the
 * consent gate — plus the original due_at regression guard, because
 * LOCAL_TOMORROW_START bound as a TEXT parameter once made every insert fail
 * silently for weeks.
 */

let lib: typeof import("./auto-tasks");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let schema: typeof import("@/db/schema");

before(async () => {
  const t = await installTestDb();
  db = t.db as never;
  pg = t.pg;
  schema = await import("@/db/schema");
  lib = await import("./auto-tasks");
});
after(teardownTestDb);
beforeEach(resetTestDb);

const admin = () =>
  db.insert(schema.users).values({
    email: "admin@x.com",
    emailNormalized: "admin@x.com",
    passwordHash: "x",
    role: "admin",
  });

/** An at-risk VIP with a given predicted value and churn risk. */
async function vip(key: string, opts: { clv?: string; churn?: number; spent?: string } = {}) {
  await db.insert(schema.customerMetrics).values({
    customerKey: key,
    firstName: "Vera",
    lastName: "Ip",
    frequencyBand: "frequent_vip",
    lifecycleStage: "At-Risk",
    recencyDays: 50,
    totalSpent: opts.spent ?? "1000",
    predictedClv: opts.clv ?? null,
    churnRisk: opts.churn ?? null,
  });
}

const openTasks = async () =>
  (await db.select().from(schema.tasks)).filter((t) => t.status === "open");

test("creates a dated reactivation task for an at-risk VIP", async () => {
  await admin();
  await vip("vip@x.com");

  const res = await lib.runAutoTasks({ limit: 10 });
  assert.equal(res.created, 1, "the insert must succeed (bare-string interpolation used to fail it)");

  const t = (await db.select().from(schema.tasks)).find((x) => x.customerKey === "vip@x.com");
  assert.ok(t, "a task was created for the at-risk VIP");
  assert.equal(t!.type, "reactivation");
  assert.equal(t!.priority, "high");
  assert.equal(t!.status, "open");
  assert.equal(t!.source, "auto", "must be marked as generated, or it can never be retired");
  assert.ok(t!.dueAt instanceof Date, "due_at is set (end of today, London) — not null, so it stays visible");
  assert.match(t!.title, /Re-engage VIP/);
});

test("a human's open task suppresses a generated one for that customer", async () => {
  // Unchanged behaviour, and the reason the source column matters: someone is
  // already on it, so don't file a second task beside theirs.
  await admin();
  await vip("vip@x.com");
  await db
    .insert(schema.tasks)
    .values({ customerKey: "vip@x.com", title: "existing", status: "open", createdBy: 1, source: "manual" });

  const res = await lib.runAutoTasks({ limit: 10 });
  assert.equal(res.created, 0, "no generated task alongside a person's open one");
});

test("THE FIX: the list is bounded — more candidates than slots does not mean more tasks", async () => {
  await admin();
  for (let i = 0; i < 40; i++) await vip(`v${String(i).padStart(2, "0")}@x.com`, { clv: String(1000 + i) });

  const res = await lib.runAutoTasks({ limit: 10 });
  assert.equal(res.created, 10);
  assert.equal((await openTasks()).length, 10, "the open set must equal the cap, not the candidate count");
});

test("THE FIX: running it again changes nothing", async () => {
  // The old job added 200 more every night for ever. Reconciling means the
  // second run is a no-op, which is what makes the count meaningful.
  await admin();
  for (let i = 0; i < 12; i++) await vip(`v${i}@x.com`, { clv: String(500 + i) });

  const first = await lib.runAutoTasks({ limit: 5 });
  const before = (await openTasks()).map((t) => t.id).sort();
  const second = await lib.runAutoTasks({ limit: 5 });
  const after = (await openTasks()).map((t) => t.id).sort();

  assert.equal(first.created, 5);
  assert.equal(second.created, 0, "nothing new on a second run");
  assert.equal(second.kept, 5, "the same five are recognised and left alone");
  assert.equal(second.retired, 0);
  assert.deepEqual(after, before, "the same task rows survive — same ids, not recreated");
});

test("THE FIX: a task that drops out of the list is retired, so the backlog rolls", async () => {
  await admin();
  await vip("stays@x.com", { clv: "5000", churn: 90 });
  await vip("drops@x.com", { clv: "100", churn: 10 });

  await lib.runAutoTasks({ limit: 2 });
  assert.equal((await openTasks()).length, 2);

  // Only one slot today: the lower-value account should fall out and be cancelled.
  const res = await lib.runAutoTasks({ limit: 1 });
  assert.equal(res.retired, 1);
  const open = await openTasks();
  assert.deepEqual(
    open.map((t) => t.customerKey),
    ["stays@x.com"],
  );
  const dropped = (await db.select().from(schema.tasks)).find((t) => t.customerKey === "drops@x.com");
  assert.equal(dropped!.status, "cancelled", "retired, not deleted — it stays auditable");
});

test("retirement NEVER touches a task a person or another system created", async () => {
  // The whole reason `source` exists. A bulk cancel keyed on a body prefix would
  // be one careless edit away from cancelling someone's real work.
  await admin();
  await vip("vip@x.com", { clv: "5000", churn: 90 });
  await db.insert(schema.tasks).values([
    { customerKey: "other@x.com", title: "call the supplier", status: "open", createdBy: 1, source: "manual" },
    { customerKey: "other2@x.com", title: "from an automation", status: "open", createdBy: 1, source: "automation" },
    { customerKey: "other3@x.com", title: "synced from google", status: "open", createdBy: 1, source: "google" },
  ]);

  await lib.runAutoTasks({ limit: 1 });
  await lib.runAutoTasks({ limit: 1 });

  const survivors = (await openTasks()).filter((t) => t.source !== "auto");
  assert.equal(survivors.length, 3, "manual, automation and google tasks must all be untouched");
});

test("ranks by money at risk, not by lifetime spend", async () => {
  // The old order was total_spent DESC, which puts the biggest past customer
  // first even if they are perfectly happy. Rank is predicted value × churn.
  await admin();
  await vip("big-but-safe@x.com", { spent: "50000", clv: "50000", churn: 1 }); // 500
  await vip("smaller-but-going@x.com", { spent: "4000", clv: "4000", churn: 90 }); // 3600

  await lib.runAutoTasks({ limit: 1 });
  const open = await openTasks();
  assert.deepEqual(
    open.map((t) => t.customerKey),
    ["smaller-but-going@x.com"],
    "the account actually at risk should win the single slot",
  );
  // The score is stored so the ordering can be checked by hand: 4000 × 90/100.
  assert.equal(Number(open[0].score), 3600);
});

test("a kept task is re-scored, so the list is ordered as well as chosen", async () => {
  // Found on production: the reconciler KEEPS tasks rather than recreating them,
  // so every task raised before the score column existed held a null score — and
  // being kept, it would have held one for ever. The dashboard orders by
  // `score DESC NULLS LAST`, and a column of nulls is no order at all: the right
  // 25 customers, arranged arbitrarily. It also matters day to day, because the
  // model re-scores every night and a task's score would otherwise be frozen at
  // whatever it was the day it was raised.
  await admin();
  await vip("v@x.com", { clv: "1000", churn: 50 });
  await lib.runAutoTasks({ limit: 5 });

  // Simulate both the pre-column state and a stale score.
  await pg.query(`UPDATE tasks SET score = NULL WHERE source = 'auto'`);
  await pg.query(`UPDATE customer_metrics SET churn_risk = 90 WHERE customer_key = 'v@x.com'`);

  const res = await lib.runAutoTasks({ limit: 5 });
  assert.equal(res.kept, 1, "the task must be kept, not recreated");
  assert.equal(res.created, 0);
  assert.equal(Number((await openTasks())[0].score), 900, "re-scored to 1000 × 90/100, not left null or stale");
});

test("a missing churn score is treated as neutral, not as certain loss", async () => {
  await admin();
  await vip("unscored@x.com", { clv: "1000" }); // churn null -> 50
  await lib.runAutoTasks({ limit: 1 });
  assert.equal(Number((await openTasks())[0].score), 500, "1000 × 50/100");
});

test("never raises outreach against someone who opted out", async () => {
  await admin();
  await vip("dnc@x.com", { clv: "9000", churn: 99 });
  await vip("ok@x.com", { clv: "10", churn: 10 });
  await pg.query(`INSERT INTO customer_tags (customer_key, tag) VALUES ('dnc@x.com', 'Do not contact')`);

  await lib.runAutoTasks({ limit: 10 });
  const keys = (await openTasks()).map((t) => t.customerKey);
  assert.ok(!keys.includes("dnc@x.com"), "the highest-value account must still be excluded — they asked us not to");
  assert.ok(keys.includes("ok@x.com"));
});

test("an email opt-out also blocks a call task", async () => {
  // canContact is asked about the "call" channel, and "Unsubscribed: email" is
  // email-only — but the SQL prefilter treats both opt-out tags as a stop,
  // because a task that says "ring them" is outreach either way. Pin the
  // behaviour so a later relaxation has to be deliberate.
  await admin();
  await vip("unsub@x.com", { clv: "9000", churn: 99 });
  await pg.query(`INSERT INTO customer_tags (customer_key, tag) VALUES ('unsub@x.com', 'Unsubscribed: email')`);

  await lib.runAutoTasks({ limit: 10 });
  assert.equal((await openTasks()).length, 0);
});

test("with no admin to fall back to, it does nothing rather than half-work", async () => {
  await vip("vip@x.com");
  const res = await lib.runAutoTasks({ limit: 10 });
  assert.deepEqual(res, { created: 0, retired: 0, kept: 0, scanned: 0, skippedNoConsent: 0 });
});
