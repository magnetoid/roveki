// → src/lib/analytics/pulse.test.ts (feedback #18, v0.5.113)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Store Pulse trend buckets — the partial-edge fix (feedback #18).
 *
 * The trend charts bucket orders by date_trunc(day|week|month) in Europe/London,
 * but the window edges are arbitrary instants ("last 90 days from now", or a
 * picker range): the FIRST bucket only contains the tail of its period and the
 * LAST bucket is the in-progress one, so the line dipped at both ends. The fix
 * keeps complete buckets only — a bucket is kept when it starts at/after the
 * window start AND ends at/before the window end — falling back to the raw rows
 * when a window is shorter than one bucket (nothing would remain otherwise).
 *
 * Also pins londonDayStart/londonDayAfter: picker days resolve to LONDON
 * midnights (not server-UTC midnights, which are 01:00 London during BST).
 */

let pulse: typeof import("@/lib/analytics/pulse");
let timeSql: typeof import("@/lib/crm/time-sql");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let nextOrderId = 1;

async function seedOrder(dateCreated: string, email: string, total = "100") {
  await db.insert(schema.wooOrders).values({
    id: nextOrderId++,
    status: "completed",
    total,
    dateCreated: new Date(dateCreated),
    emailNormalized: email,
  });
}

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  pulse = await import("@/lib/analytics/pulse");
  timeSql = await import("@/lib/crm/time-sql");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  nextOrderId = 1;
});

/* ------------------------------------------------------------------ */
/* londonDayStart / londonDayAfter                                     */
/* ------------------------------------------------------------------ */

test("londonDayStart: London midnight in BST, GMT, and on both DST-transition days", () => {
  // BST (summer): London midnight = 23:00 UTC the previous day.
  assert.equal(timeSql.londonDayStart("2026-07-01")?.toISOString(), "2026-06-30T23:00:00.000Z");
  // GMT (winter): London midnight = UTC midnight.
  assert.equal(timeSql.londonDayStart("2026-01-15")?.toISOString(), "2026-01-15T00:00:00.000Z");
  // Spring-forward day (2026-03-29, clocks jump at 01:00): midnight is still GMT.
  assert.equal(timeSql.londonDayStart("2026-03-29")?.toISOString(), "2026-03-29T00:00:00.000Z");
  // Fall-back day (2026-10-25, clocks fall at 02:00): midnight is still BST.
  assert.equal(timeSql.londonDayStart("2026-10-25")?.toISOString(), "2026-10-24T23:00:00.000Z");
  assert.equal(timeSql.londonDayStart("nonsense"), undefined);
  assert.equal(timeSql.londonDayStart(null), undefined);
});

test("londonDayAfter: exclusive end crosses the 23h/25h DST days correctly", () => {
  // Day after the 23-hour spring-forward day.
  assert.equal(timeSql.londonDayAfter("2026-03-29")?.toISOString(), "2026-03-29T23:00:00.000Z");
  // Day after the 25-hour fall-back day.
  assert.equal(timeSql.londonDayAfter("2026-10-25")?.toISOString(), "2026-10-26T00:00:00.000Z");
  // Plain summer day: next London midnight.
  assert.equal(timeSql.londonDayAfter("2026-07-01")?.toISOString(), "2026-07-01T23:00:00.000Z");
});

/* ------------------------------------------------------------------ */
/* Complete-bucket trimming on the trend queries                       */
/* ------------------------------------------------------------------ */

// Window: Wed 6 May → Wed 3 Jun 2026 (exclusive), all in BST. The London week
// buckets are Mon 4 May (partial: starts before the window), Mon 11 May … Mon
// 25 May (complete), Mon 1 Jun (partial: ends after the window).
const WIN = { from: new Date("2026-05-06T00:00:00Z"), to: new Date("2026-06-03T00:00:00Z") };

test("revenueOrdersTrend drops the partial first and last buckets", async () => {
  await seedOrder("2026-05-07T12:00:00Z", "a@x.com"); // Thu of the partial leading week
  await seedOrder("2026-05-12T12:00:00Z", "a@x.com"); // Tue of the complete week 11 May
  await seedOrder("2026-06-01T12:00:00Z", "c@x.com"); // Mon of the partial trailing week

  const rows = await pulse.revenueOrdersTrend(WIN, "week");
  assert.deepEqual(
    rows.map((r) => r.x),
    ["05-11"],
    "only the fully-inside week survives; both edge buckets are partial",
  );
  assert.equal(rows[0].orders, 1);
});

test("revenueOrdersTrend falls back to raw buckets when the window is shorter than one bucket", async () => {
  await seedOrder("2026-05-12T12:00:00Z", "a@x.com");
  // Tue → Thu of the same week: every bucket is partial — show it rather than an empty chart.
  const rows = await pulse.revenueOrdersTrend(
    { from: new Date("2026-05-12T00:00:00Z"), to: new Date("2026-05-14T00:00:00Z") },
    "week",
  );
  assert.equal(rows.length, 1, "degenerate sub-bucket window keeps its partial bucket");
});

test("newVsReturning drops partial edge buckets too", async () => {
  await seedOrder("2026-05-07T12:00:00Z", "a@x.com"); // first order (leading partial week)
  await seedOrder("2026-05-12T12:00:00Z", "a@x.com"); // returning, complete week
  await seedOrder("2026-06-01T12:00:00Z", "c@x.com"); // new, trailing partial week

  const rows = await pulse.newVsReturning(WIN, "week");
  assert.deepEqual(
    rows.map((r) => r.x),
    ["05-11"],
  );
  assert.equal(rows[0].returning, 1);
  assert.equal(rows[0].new, 0);
});

test("pulseKpis: spark series drops partial edge weeks but window totals keep every order", async () => {
  await seedOrder("2026-05-07T12:00:00Z", "a@x.com");
  await seedOrder("2026-05-12T12:00:00Z", "a@x.com");
  await seedOrder("2026-06-01T12:00:00Z", "c@x.com");

  const kpis = await pulse.pulseKpis(WIN);
  const orders = kpis.find((k) => k.key === "orders");
  assert.ok(orders);
  assert.equal(orders.value, 3, "KPI totals are window sums — unaffected by bucket trimming");
  assert.deepEqual(orders.spark, [1], "sparkline shows complete weeks only");
});
