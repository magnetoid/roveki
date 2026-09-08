import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * My Day must never hide a task a person wrote down.
 *
 * There was no test on this ordering at all, which is how the previous version
 * shipped with a comment promising human tasks were "never pushed off the list"
 * while the SQL guaranteed they were the first thing cut. The generated worklist
 * is capped at 25 and the window is 30, so five human tasks fitted and the rest
 * disappeared from the one screen someone checks every morning.
 *
 * The seeds below reproduce production shape: a full generated worklist, all of
 * it overdue (generated tasks are dated the day they are raised), against human
 * tasks with a mix of due dates.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let dash: typeof import("./dashboard");

before(async () => {
  ({ pg } = await installTestDb());
  dash = await import("./dashboard");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  await pg.query(
    `INSERT INTO users (id, email, email_normalized, password_hash, name, role, active)
     VALUES (1,'u@x.com','u@x.com','x','U','admin',true) ON CONFLICT (id) DO NOTHING`,
  );
});

const DAY = 86_400_000;
const iso = (d: number) => new Date(Date.now() + d * DAY).toISOString();

async function task(o: { title: string; source: string; score?: number | null; dueDays: number | null }) {
  await pg.query(
    `INSERT INTO tasks (customer_key, title, status, source, score, due_at, assigned_user_id, created_by)
     VALUES ('c@x.com', $1, 'open', $2, $3, $4::timestamptz, 1, 1)`,
    [o.title, o.source, o.score == null ? null : String(o.score), o.dueDays == null ? null : iso(o.dueDays)],
  );
}

test("THE ONE THAT MATTERS: a full generated worklist cannot push a human task off My Day", async () => {
  // 25 generated tasks, all overdue and all scored — the steady state.
  for (let i = 0; i < 25; i++) {
    await task({ title: `auto ${i}`, source: "auto", score: 1000 - i, dueDays: -1 });
  }
  // 9 human tasks, as in production. Deliberately NOT overdue: a task due
  // tomorrow is exactly the case that ordering on score alone would not save,
  // because it loses on the urgency bucket before score is ever read.
  for (let i = 0; i < 9; i++) {
    await task({ title: `human ${i}`, source: "manual", score: null, dueDays: 1 });
  }

  const rows = await dash.listMyOpenTasks(1, 30);
  assert.equal(rows.length, 30, "the window is full");

  const humans = rows.filter((r) => r.title.startsWith("human"));
  assert.equal(humans.length, 9, `all 9 human tasks must be visible, got ${humans.length}`);
  // And they lead, because a person chose to write them down.
  assert.deepEqual(
    rows.slice(0, 9).map((r) => r.title).sort(),
    Array.from({ length: 9 }, (_, i) => `human ${i}`).sort(),
  );
});

test("within the human group, urgency still decides", async () => {
  await task({ title: "human upcoming", source: "manual", score: null, dueDays: 5 });
  await task({ title: "human overdue", source: "manual", score: null, dueDays: -3 });
  await task({ title: "human today", source: "manual", score: null, dueDays: 0 });

  const rows = await dash.listMyOpenTasks(1, 30);
  assert.deepEqual(
    rows.map((r) => r.title),
    ["human overdue", "human today", "human upcoming"],
    "origin outranks urgency, but urgency still orders within an origin",
  );
});

test("within the generated group, the biggest account at risk still leads", async () => {
  await task({ title: "auto small", source: "auto", score: 10, dueDays: -1 });
  await task({ title: "auto big", source: "auto", score: 9000, dueDays: -1 });

  const rows = await dash.listMyOpenTasks(1, 30);
  assert.deepEqual(rows.map((r) => r.title), ["auto big", "auto small"]);
});

test("an UNDATED human task is not buried under the generated list either", async () => {
  // The residual case, and the reason origin is the FIRST sort key rather than
  // the second. `(due_at IS NULL) ASC` sends undated rows to the back, so with
  // origin in second place an ordinary "ring them at some point" task still lost
  // to 25 dated generated rows and still fell off a 30-row window.
  for (let i = 0; i < 25; i++) {
    await task({ title: `auto ${i}`, source: "auto", score: 1000 - i, dueDays: -1 });
  }
  for (let i = 0; i < 6; i++) {
    await task({ title: `human undated ${i}`, source: "manual", score: null, dueDays: null });
  }

  const rows = await dash.listMyOpenTasks(1, 30);
  const humans = rows.filter((r) => r.title.startsWith("human"));
  assert.equal(humans.length, 6, "an undated human task is still a human task");
  assert.ok(rows[0].title.startsWith("human"), "and it leads");
});

test("within one person's own tasks, a dated one still comes before an undated one", async () => {
  await task({ title: "human undated", source: "manual", score: null, dueDays: null });
  await task({ title: "human dated", source: "manual", score: null, dueDays: 3 });

  const rows = await dash.listMyOpenTasks(1, 30);
  assert.deepEqual(
    rows.map((r) => r.title),
    ["human dated", "human undated"],
    "a chosen date is a promise; no date is not",
  );
});
