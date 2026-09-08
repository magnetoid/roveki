// → src/lib/crm/deals.characterization.test.ts (B5, v0.5.x)
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * CHARACTERIZATION of the read paths in crm/deals.ts BEFORE they migrate from
 * raw SQL to drizzle (B5). These pin the exact rows/shapes the three raw-SQL
 * readers return today, so the drizzle rewrite is provably output-identical:
 *
 *  1. the computed `customerName` — coalesce(full name → email → customer_key),
 *     with the nullif(trim(...)) that turns an all-blank name into a fallback;
 *  2. the leftJoin to users → null ownerName when a deal has no owner;
 *  3. listBoardDeals orders by updated_at DESC; listDealsForCompany by
 *     created_at DESC;
 *  4. listDealsForCompany's OR-match: a deal attached by company_name OR whose
 *     customer_key belongs to a contact in that company (customer_contact),
 *     with no duplicate row when both are true.
 */

let deals: typeof import("@/lib/crm/deals");
let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let schema: typeof import("@/db/schema");
let userId: number;

/** A metrics row is what supplies first/last/email for the customerName expr. */
async function seedMetrics(rows: Array<{ key: string; first?: string | null; last?: string | null; email?: string | null }>) {
  for (const r of rows) {
    await db.insert(schema.customerMetrics).values({
      customerKey: r.key,
      email: r.email ?? null,
      firstName: r.first ?? null,
      lastName: r.last ?? null,
      source: "woo",
    });
  }
}

async function insertDeal(d: {
  customerKey?: string | null;
  companyName?: string | null;
  title: string;
  stage?: string;
  value?: string | null;
  ownerId?: number | null;
  createdAt?: Date;
  updatedAt?: Date;
}): Promise<number> {
  const [row] = await db
    .insert(schema.deals)
    .values({
      customerKey: d.customerKey ?? null,
      companyName: d.companyName ?? null,
      title: d.title,
      stage: d.stage ?? "lead",
      value: d.value ?? null,
      ownerId: d.ownerId ?? null,
      createdBy: userId,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    })
    .returning({ id: schema.deals.id });
  return row.id;
}

before(async () => {
  db = (await installTestDb()).db as never;
  schema = await import("@/db/schema");
  deals = await import("@/lib/crm/deals");
});
after(teardownTestDb);
beforeEach(async () => {
  await resetTestDb();
  const [u] = await db
    .insert(schema.users)
    .values({ email: "owner@test.dev", emailNormalized: "owner@test.dev", name: "Olivia Owner", role: "sales", passwordHash: "x" })
    .returning({ id: schema.users.id });
  userId = u.id;
});

test("listBoardDeals: customerName resolves full name → email → key; ownerName null when unowned", async () => {
  await seedMetrics([
    { key: "jane@x.com", first: "Jane", last: "Doe", email: "jane@x.com" },
    { key: "eve@x.com", first: null, last: null, email: "eve@x.com" }, // name blank → email
    // "ghost@x.com" deliberately has NO metrics row → customerName = the key itself
  ]);
  const t0 = new Date("2026-01-01T00:00:00Z");
  const t1 = new Date("2026-02-01T00:00:00Z");
  const t2 = new Date("2026-03-01T00:00:00Z");
  await insertDeal({ customerKey: "jane@x.com", title: "Named", ownerId: userId, updatedAt: t1 });
  await insertDeal({ customerKey: "eve@x.com", title: "EmailOnly", ownerId: null, updatedAt: t2 });
  await insertDeal({ customerKey: "ghost@x.com", title: "NoMetrics", ownerId: userId, updatedAt: t0 });

  const board = await deals.listBoardDeals();
  // updated_at DESC → eve (t2), jane (t1), ghost (t0)
  assert.deepEqual(board.map((d) => d.title), ["EmailOnly", "Named", "NoMetrics"]);
  const byTitle = new Map(board.map((d) => [d.title, d]));
  assert.equal(byTitle.get("Named")?.customerName, "Jane Doe");
  assert.equal(byTitle.get("EmailOnly")?.customerName, "eve@x.com");
  assert.equal(byTitle.get("NoMetrics")?.customerName, "ghost@x.com");
  assert.equal(byTitle.get("Named")?.ownerName, "Olivia Owner");
  assert.equal(byTitle.get("EmailOnly")?.ownerName, null, "unowned deal → null ownerName");
});

test("listBoardDeals: partial name (first only) trims the trailing space", async () => {
  await seedMetrics([{ key: "mono@x.com", first: "Cher", last: null, email: "mono@x.com" }]);
  await insertDeal({ customerKey: "mono@x.com", title: "Mononym", updatedAt: new Date("2026-01-01T00:00:00Z") });
  const [d] = await deals.listBoardDeals();
  assert.equal(d.customerName, "Cher", "trailing space from empty last name is trimmed away");
});

test("getDealById: returns the computed row; null for a missing id", async () => {
  await seedMetrics([{ key: "jane@x.com", first: "Jane", last: "Doe", email: "jane@x.com" }]);
  const id = await insertDeal({ customerKey: "jane@x.com", title: "Solo", value: "1250.5", ownerId: userId });
  const found = await deals.getDealById(id);
  assert.equal(found?.id, id);
  assert.equal(found?.title, "Solo");
  assert.equal(found?.customerName, "Jane Doe");
  assert.equal(found?.ownerName, "Olivia Owner");
  assert.equal(found?.value, "1250.5000", "money column returns numeric scale-4 string");
  assert.equal(await deals.getDealById(999999), null);
});

test("listDealsForCompany: matches by company_name OR contact membership, created_at DESC, no dup", async () => {
  await seedMetrics([
    { key: "a@x.com", first: "Anna", last: "A", email: "a@x.com" },
    { key: "b@x.com", first: "Ben", last: "B", email: "b@x.com" },
  ]);
  // Contact b belongs to "Acme" via customer_contact; contact a does not.
  await db.insert(schema.customerContact).values({ customerKey: "b@x.com", company: "Acme" });
  await db.insert(schema.customerContact).values({ customerKey: "a@x.com", company: "Other Ltd" });

  const t0 = new Date("2026-01-01T00:00:00Z");
  const t1 = new Date("2026-02-01T00:00:00Z");
  const t2 = new Date("2026-03-01T00:00:00Z");
  // Matches by company_name column directly:
  const byName = await insertDeal({ companyName: "Acme", customerKey: "a@x.com", title: "ByCompanyName", createdAt: t1 });
  // Matches because customer b is an Acme contact:
  const byContact = await insertDeal({ companyName: null, customerKey: "b@x.com", title: "ByContact", createdAt: t2 });
  // Matches BOTH (company_name = Acme AND its customer_key is an Acme contact) → must appear once:
  const both = await insertDeal({ companyName: "Acme", customerKey: "b@x.com", title: "Both", createdAt: t0 });
  // No match at all:
  await insertDeal({ companyName: "Zzz", customerKey: "a@x.com", title: "Unrelated", createdAt: t2 });

  const rows = await deals.listDealsForCompany("Acme");
  // created_at DESC → ByContact (t2), ByCompanyName (t1), Both (t0)
  assert.deepEqual(rows.map((r) => r.title), ["ByContact", "ByCompanyName", "Both"]);
  assert.equal(rows.filter((r) => r.id === both).length, 1, "deal matching both predicates appears exactly once");
  assert.equal(rows.find((r) => r.id === byContact)?.customerName, "Ben B");
  assert.equal(rows.find((r) => r.id === byName)?.customerName, "Anna A");
});
