import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * The two contact lookups people type into all day: ⌘K's Contacts group and the
 * "Create new order" customer picker.
 *
 * Both were rewritten from `customer_metrics LEFT JOIN customer_contact WHERE
 * <m preds> OR <cc preds>` into a UNION of per-table lookups, because Postgres
 * cannot push a disjunction through a join and so could never use an index on
 * either side. That rewrite has exactly one way to go wrong that a casual test
 * would not notice: it can silently stop matching on the columns that live in
 * the OTHER table. A contact findable only by their company, or only by their
 * phone number, simply stops coming back — and no error is raised, the list is
 * just quietly short. Tests 1 and 2 are that check; they fail on a rewrite that
 * only handles the customer_metrics side.
 *
 * The seed rows are all traps. Every one of them is reachable by exactly one
 * route, so a dropped arm shows up as a missing row rather than as a subtly
 * reordered list.
 *
 * NOTE: assert RESULTS only, never plans. PGlite ships one extension (plpgsql) —
 * there is no pg_trgm here, so the indexes these queries were reshaped for do
 * not exist in this environment and EXPLAIN would prove nothing.
 */
let pg: PGlite;
let search: typeof import("./contact-search");

before(async () => {
  ({ pg } = await installTestDb());
  await pg.query("SET TIME ZONE 'UTC'");
  search = await import("./contact-search");
});

beforeEach(async () => {
  await resetTestDb();
  await pg.query(`INSERT INTO customer_metrics (customer_key, email, first_name, last_name, total_spent) VALUES
    ('sarah@bright skin clinic.co.uk', 'sarah@bright skin clinic.co.uk', 'Sarah', 'Jones', 900),
    ('coonly@x.com',            'coonly@x.com',            'Chris', 'Ng',    700),
    ('phoneonly@x.com',         'phoneonly@x.com',         'Pat',   'Nolan', 800),
    ('nil@x.com',               NULL,                      NULL,    NULL,    500),
    ('pct_%_user@x.com',        'pct_%_user@x.com',        'Per',   'Cent',  600)`);
  await pg.query(`INSERT INTO customer_contact (customer_key, phone, company) VALUES
    ('sarah@bright skin clinic.co.uk', '07700 900123',      'Bright Skin Clinic Ltd'),
    ('coonly@x.com',            NULL,                'Bloomsbury Aesthetics'),
    ('phoneonly@x.com',         '+44 (0)7911 654321', NULL),
    ('orphan@nowhere.com',      '07000 000000',      'Bloomsbury Annex')`);
});

after(teardownTestDb);

const keys = (rows: { key: string }[]) => rows.map((r) => r.key);
const pickerKeys = (rows: { customerKey: string }[]) => rows.map((r) => r.customerKey);

test("finds a contact reachable ONLY by company", async () => {
  // Chris Ng has no phone and nothing in his name, email or key says
  // "bloomsbury" — the ONLY route to him is customer_contact.company. A rewrite
  // that forgets the customer_contact arm returns [] here and looks fine
  // everywhere else.
  const rows = await search.searchContactsForPalette("%bloomsbury%", 6);
  assert.deepEqual(keys(rows), ["coonly@x.com"]);

  const picked = await search.searchCustomersForPicker("bloomsbury");
  assert.deepEqual(pickerKeys(picked), ["coonly@x.com"]);
});

test("finds a contact reachable ONLY by phone", async () => {
  // Pat Nolan has no company. The picker must find them from a typed number,
  // however the store happened to format it.
  for (const q of ["07911 654321", "654321", "7911654321"]) {
    const picked = await search.searchCustomersForPicker(q);
    assert.deepEqual(pickerKeys(picked), ["phoneonly@x.com"], `picker failed for "${q}"`);
  }
  // ⌘K matches the phone as stored rather than digits-only, so it needs the
  // literal formatting — but it must still reach across to customer_contact.
  const rows = await search.searchContactsForPalette("%7911 654321%", 6);
  assert.deepEqual(keys(rows), ["phoneonly@x.com"]);
});

test("a contact matching on BOTH sides appears exactly once", async () => {
  // Sarah's email contains "bright skin clinic" AND her company is "Bright Skin Clinic Ltd",
  // so she comes back from both arms of the UNION. With UNION ALL she is
  // returned twice and burns two of the six result slots. This is the test that
  // pins UNION (distinct) — the /orders filter uses UNION ALL deliberately, and
  // the two are one careless "consistency" edit apart.
  const rows = await search.searchContactsForPalette("%bright skin clinic%", 6);
  assert.deepEqual(keys(rows), ["sarah@bright skin clinic.co.uk"]);

  const picked = await search.searchCustomersForPicker("bright skin clinic");
  assert.deepEqual(pickerKeys(picked), ["sarah@bright skin clinic.co.uk"]);
});

test("a customer_contact row with no customer_metrics row never appears", async () => {
  // "Bloomsbury Annex" matches the company predicate, but orphan@nowhere.com is
  // not a customer. The old query could not surface it because customer_metrics
  // was the driving table; the rewrite preserves that with an INNER join back.
  // Note this searches the same term as test 1 — so if the orphan leaked, that
  // test would fail too.
  const rows = await search.searchContactsForPalette("%annex%", 6);
  assert.deepEqual(rows, []);
  assert.deepEqual(await search.searchCustomersForPicker("annex"), []);
});

test("LIKE metacharacters in the picker are matched literally", async () => {
  // Without `escape '\'` on every UNION arm, "%" matches the entire customer
  // base and the operator gets a random eight.
  const picked = await search.searchCustomersForPicker("pct_%");
  assert.deepEqual(pickerKeys(picked), ["pct_%_user@x.com"]);

  const wild = await search.searchCustomersForPicker("%%");
  assert.deepEqual(wild, [], "a bare wildcard must not match everything");
});

test("⌘K matches on customer_key; the picker deliberately does not", async () => {
  // nil@x.com has a NULL email and no name — the key is the only thing left to
  // match. The asymmetry is intentional: the palette navigates to a record, the
  // picker puts a person on an order, where a raw key match is noise. Pinned so
  // nobody "fixes" the inconsistency.
  const rows = await search.searchContactsForPalette("%nil%", 6);
  assert.deepEqual(keys(rows), ["nil@x.com"]);
  assert.equal(rows[0].label, "nil@x.com", "falls back to the key when name and email are null");

  assert.deepEqual(await search.searchCustomersForPicker("nil"), []);
});

test("a phone search needs at least five digits to count as one", async () => {
  // "0770" would otherwise match half the customer base through a house number.
  const picked = await search.searchCustomersForPicker("0770");
  assert.deepEqual(pickerKeys(picked), [], "four digits is not a phone search");

  const enough = await search.searchCustomersForPicker("900123");
  assert.deepEqual(pickerKeys(enough), ["sarah@bright skin clinic.co.uk"]);
});

test("results are ranked by spend, highest first", async () => {
  // Everyone matches "x.com" except Sarah. Spend order: phoneonly 800,
  // coonly 700, pct 600, nil 500.
  const rows = await search.searchContactsForPalette("%x.com%", 6);
  assert.deepEqual(keys(rows), ["phoneonly@x.com", "coonly@x.com", "pct_%_user@x.com", "nil@x.com"]);
});

test("ties are broken deterministically, so the LIMIT is stable", async () => {
  // Every manually-added contact sits at total_spent 0, so ties are the norm,
  // not an edge case. Without a tiebreak the LIMIT picks arbitrarily and the
  // same search returns different people on different runs.
  await pg.query(`INSERT INTO customer_metrics (customer_key, email, first_name, total_spent) VALUES
    ('tie-c@t.com', 'tie-c@t.com', 'C', 0),
    ('tie-a@t.com', 'tie-a@t.com', 'A', 0),
    ('tie-b@t.com', 'tie-b@t.com', 'B', 0)`);
  const first = await search.searchContactsForPalette("%tie-%", 2);
  const second = await search.searchContactsForPalette("%tie-%", 2);
  assert.deepEqual(keys(first), ["tie-a@t.com", "tie-b@t.com"]);
  assert.deepEqual(keys(first), keys(second));
});

test("the palette limit is clamped to a sane range", async () => {
  // It is interpolated into the SQL rather than parameterized, and the caller
  // derives it from a URL parameter.
  assert.equal((await search.searchContactsForPalette("%x.com%", 2)).length, 2);
  assert.equal((await search.searchContactsForPalette("%x.com%", 0)).length, 4, "0 falls back, not empty");
  assert.equal((await search.searchContactsForPalette("%x.com%", 9999)).length, 4);
  assert.equal((await search.searchContactsForPalette("%x.com%", NaN)).length, 4);
});

test("a one-character picker query returns nothing rather than everything", async () => {
  assert.deepEqual(await search.searchCustomersForPicker("x"), []);
  assert.deepEqual(await search.searchCustomersForPicker(""), []);
  assert.deepEqual(await search.searchCustomersForPicker("   "), []);
});
