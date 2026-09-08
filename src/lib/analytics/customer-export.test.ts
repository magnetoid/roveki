import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";
import { CUSTOMER_CSV_COLUMNS } from "@/lib/export/csv";

/**
 * Deep sweep 2026-08-01: the customer CSV export reused the PAGE loader with a
 * 100,000 limit, so exporting ~33k contacts issued six queries — the base
 * select, a count(*) the export never reads, and four more from attachRowExtras
 * (a GROUP BY over the whole messages table, a customer_profile scan, a
 * customer_contact scan, and a DISTINCT ON over calls), each binding the entire
 * key list as one `= any($1::text[])` parameter, ~1 MB per request on
 * neon-http. All four results were discarded: the CSV writes none of those
 * columns. attachRowExtras' own docstring promises the batching is "bounded by
 * the page size"; on this path there was no page.
 *
 * The test that matters is the CONTRACT one: every column the CSV writes must
 * still be present. A projection that silently drops a column would turn a
 * performance fix into blank cells in someone's spreadsheet, which is a far
 * worse outcome than the slow query.
 */

let queries: typeof import("./queries");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  queries = await import("./queries");
});
after(teardownTestDb);

beforeEach(async () => {
  await resetTestDb();
  await db.insert(schema.customerMetrics).values([
    {
      customerKey: "big@x.com",
      email: "big@x.com",
      firstName: "Big",
      lastName: "Spender",
      ordersCount: 9,
      totalSpent: "900",
      rfmSegment: "champions",
      lifecycleStage: "active",
      recencyDays: 3,
      source: "woo",
    },
    {
      customerKey: "small@x.com",
      email: "small@x.com",
      firstName: "Small",
      lastName: "Fry",
      ordersCount: 1,
      totalSpent: "10",
      rfmSegment: "new",
      lifecycleStage: "new",
      recencyDays: 200,
      source: "woo",
    },
  ]);
});

test("every column the CSV writes survives the export projection", async () => {
  const rows = await queries.allCustomersForExport({});
  assert.equal(rows.length, 2);

  // Derived from CUSTOMER_CSV_COLUMNS, not hand-listed: a column added to the
  // CSV without being added to the projection fails HERE rather than shipping
  // as an empty column in a customer's spreadsheet.
  const missing: string[] = [];
  for (const col of CUSTOMER_CSV_COLUMNS) {
    const v = col.get(rows[0] as never);
    if (v === undefined) missing.push(col.header);
  }
  assert.deepEqual(
    missing,
    [],
    `the export selects too few columns — these CSV headers would be blank:\n  ${missing.join("\n  ")}`,
  );
});

test("the values are the real ones, not just present", async () => {
  const rows = await queries.allCustomersForExport({});
  const big = rows.find((r) => r.email === "big@x.com")!;
  assert.equal(big.firstName, "Big");
  assert.equal(Number(big.totalSpent), 900);
  assert.equal(big.rfmSegment, "champions");
  assert.equal(big.ordersCount, 9);
});

test("ordered biggest-spender first, like the list it exports", async () => {
  const rows = await queries.allCustomersForExport({});
  assert.deepEqual(
    rows.map((r) => r.email),
    ["big@x.com", "small@x.com"],
  );
});

test("filters still apply — an export must not quietly widen to everyone", async () => {
  // The dangerous failure for an export is exporting MORE people than the
  // operator was looking at: a marketing list built from a filtered view that
  // silently contains the whole book.
  const filtered = await queries.allCustomersForExport({ lifecycle: "active" });
  assert.deepEqual(
    filtered.map((r) => r.email),
    ["big@x.com"],
  );
});

test("a segment filter still restricts the export to that segment", async () => {
  const [seg] = await db
    .insert(schema.segments)
    .values({ slug: "vip", name: "VIP", criteria: { match: "all", conditions: [] } })
    .returning({ id: schema.segments.id });
  await db.insert(schema.segmentMembers).values({ segmentId: seg!.id, customerKey: "small@x.com" });

  const rows = await queries.allCustomersForExport({ segmentId: seg!.id });
  assert.deepEqual(
    rows.map((r) => r.email),
    ["small@x.com"],
    "the segment join must survive the rewrite — exporting the wrong audience is worse than a slow query",
  );
});
