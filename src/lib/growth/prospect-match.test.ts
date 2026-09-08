import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * matchPlacesToCustomers — conservative cross-reference of Lead Finder results
 * against existing customers. Verifies domain / phone / near-exact-company
 * matching, the order-history flag, the free-mail-domain exclusion, and that a
 * partial company name does NOT match.
 *
 * Runs against the REAL migrated schema (shared fixture) — not hand-rolled DDL —
 * so the query stays honest about customer_metrics / customer_contact columns.
 */
let match: typeof import("./prospect-match");
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];

before(async () => {
  ({ pg } = await installTestDb());
  // Install the DB holder BEFORE importing the module — its getClient() capture
  // must see the fixture DB.
  match = await import("./prospect-match");
});

beforeEach(async () => {
  await resetTestDb();
  // org_id/project_id default to 'default' (seeded by resetTestDb); source/counts
  // carry their schema defaults — we only set the columns the matcher reads.
  await pg.query(`INSERT INTO customer_metrics (customer_key, email, orders_count) VALUES
    ('info@meliorclinics.co.uk', 'info@meliorclinics.co.uk', 5),
    ('john@gmail.com', 'john@gmail.com', 0),
    ('hello@acme.co.uk', 'hello@acme.co.uk', 0),
    ('x@gmail.com', 'x@gmail.com', 2)`);
  await pg.query(`INSERT INTO customer_contact (customer_key, phone, company) VALUES
    ('info@meliorclinics.co.uk', '+44 20 7946 0111', 'Melior Clinics Ltd'),
    ('john@gmail.com', '0161 496 0123', 'Skin Deep'),
    ('x@gmail.com', NULL, 'Bright Smile Dental')`);
  // hello@acme.co.uk deliberately has NO customer_contact row (LEFT JOIN domain match).
});

after(teardownTestDb);

test("matches on website domain vs customer email domain, carries order status", async () => {
  const m = await match.matchPlacesToCustomers([
    { placeId: "p1", name: "Melior Clinics", phone: "0207 946 0111", website: "https://meliorclinics.co.uk/book" },
  ]);
  assert.equal(m.p1?.customerKey, "info@meliorclinics.co.uk");
  assert.equal(m.p1?.reason, "domain");
  assert.equal(m.p1?.hasOrders, true);
});

test("matches on phone; a free-mail customer is never a domain match", async () => {
  const m = await match.matchPlacesToCustomers([
    { placeId: "p2", name: "Skin Deep Aesthetics", phone: "0161 496 0123", website: null },
    { placeId: "p7", name: "Gmail Co", phone: null, website: "https://gmail.com" },
  ]);
  assert.equal(m.p2?.customerKey, "john@gmail.com");
  assert.equal(m.p2?.reason, "phone");
  assert.equal(m.p2?.hasOrders, false);
  assert.equal(m.p7, undefined); // gmail.com is free-mail → never a domain match
});

test("domain match works with no contact row; near-exact company match works", async () => {
  const m = await match.matchPlacesToCustomers([
    { placeId: "p4", name: "Acme", phone: null, website: "https://www.acme.co.uk" },
    { placeId: "p5", name: "Bright Smile Dental", phone: null, website: null },
  ]);
  assert.equal(m.p4?.customerKey, "hello@acme.co.uk");
  assert.equal(m.p4?.reason, "domain");
  assert.equal(m.p5?.customerKey, "x@gmail.com");
  assert.equal(m.p5?.reason, "company");
  assert.equal(m.p5?.hasOrders, true);
});

test("conservative: a partial company name and an unrelated business do NOT match", async () => {
  const m = await match.matchPlacesToCustomers([
    { placeId: "p6", name: "Smile", phone: null, website: null },
    { placeId: "p8", name: "Totally Unrelated Co", phone: "0999 000 0000", website: "https://nomatch.example" },
  ]);
  assert.equal(m.p6, undefined);
  assert.equal(m.p8, undefined);
});
