import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * An address typed on a quote is remembered, so the next quote for the same
 * customer isn't blank again.
 *
 * The whole thing rests on ONE rule — **only empty fields are filled** — and
 * that rule is what makes it safe to do without asking. An operator may
 * deliberately ship an order somewhere else (a clinic's second branch, a
 * customer's hotel), and if that overwrote their record the CRM would fill up
 * with the last place anything happened to go. So a customer who already has an
 * address is never touched; one who has none gets the first real one typed.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let mod: typeof import("./contact-learn");

const KEY = "ada@example.com";

const FULL = {
  first_name: "Ada",
  last_name: "Lovelace",
  address_1: "12 Kingsthorpe Rd",
  city: "Northampton",
  postcode: "NN4 7HR",
  country: "GB",
  phone: "+447944307250",
  company: "Analytical Ltd",
};

async function contactRow() {
  const { rows } = await pg.query<{
    address1: string | null;
    city: string | null;
    postcode: string | null;
    country: string | null;
    phone: string | null;
    company: string | null;
    manual_fields: string[] | null;
  }>(
    `SELECT address1, city, postcode, country, phone, company, manual_fields
       FROM customer_contact WHERE customer_key = $1`,
    [KEY],
  );
  return rows[0] ?? null;
}

/** What the WooCommerce billing import would carry for this customer — a
 * DIFFERENT address in every field, so anything that survives survived on
 * purpose. sourceDate is later than the learned row so the upsert's
 * `source_date >=` guard lets it through: without that this would prove nothing. */
function storeBilling() {
  return {
    customerKey: KEY,
    name: "Ada Lovelace",
    phone: "+440000000000",
    company: "Store Ltd",
    address1: "99 Store Lane",
    address2: null,
    city: "Storeville",
    state: null,
    postcode: "ZZ1 1ZZ",
    country: "GB",
    sourceDate: new Date("2030-01-01T00:00:00Z"),
  };
}

before(async () => {
  ({ pg } = await installTestDb());
  mod = await import("./contact-learn");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("a customer with nothing on file learns the address typed on the quote", async () => {
  // The reported case: known by name and phone, never shipped to, so every quote
  // started blank and the address was retyped each time.
  const r = await mod.learnContactFromDraft(KEY, FULL);
  assert.deepEqual(r.learned.sort(), ["address1", "city", "company", "country", "phone", "postcode"]);
  const row = await contactRow();
  assert.equal(row?.address1, "12 Kingsthorpe Rd");
  assert.equal(row?.postcode, "NN4 7HR");
  assert.equal(row?.phone, "+447944307250");
});

test("ONLY BLANKS — a one-off delivery elsewhere never rewrites their real address", async () => {
  // The rule the whole feature depends on. Without it, shipping a single order
  // to a customer's hotel would replace the address every future order goes to.
  await pg.query(
    `INSERT INTO customer_contact (customer_key, address1, city, postcode, country)
     VALUES ($1, '1 Real Street', 'York', 'YO1 9ZZ', 'GB')`,
    [KEY],
  );
  const r = await mod.learnContactFromDraft(KEY, {
    address_1: "The Grand Hotel",
    city: "Brighton",
    postcode: "BN1 2FW",
    country: "GB",
    phone: "+447944307250",
  });
  const row = await contactRow();
  assert.equal(row?.address1, "1 Real Street", "their real address is untouched");
  assert.equal(row?.city, "York");
  assert.equal(row?.postcode, "YO1 9ZZ");
  // …but a genuinely blank field is still filled, which is the point.
  assert.equal(row?.phone, "+447944307250", "the phone was empty, so it is learned");
  assert.deepEqual(r.learned, ["phone"]);
});

test("PINNED, so the nightly store sync can't quietly undo it — PROVEN BY RUNNING THE SYNC", async () => {
  // This test used to assert that the string "address1" appeared in
  // manual_fields and stop there. It passed. The protection did not exist:
  // upsertContacts honoured manual_fields for name/phone/company only, and the
  // postal columns took a plain COALESCE, so a learned address was replaced by
  // the next order carrying billing. Three separate comments and a changelog
  // entry claimed otherwise, and the test could not contradict any of them
  // because it never ran the statement it was making claims about.
  //
  // So it now runs the real WooCommerce contact upsert with a DIFFERENT billing
  // address and checks what actually survives.
  const { upsertContacts } = await import("@/lib/woo/contacts");

  await mod.learnContactFromDraft(KEY, FULL);
  assert.equal((await contactRow())?.address1, "12 Kingsthorpe Rd");

  await upsertContacts([storeBilling()]);

  const row = await contactRow();
  assert.equal(row?.address1, "12 Kingsthorpe Rd", "the learned address SURVIVES the store sync");
  assert.equal(row?.city, "Northampton");
  assert.equal(row?.postcode, "NN4 7HR");
  assert.equal(row?.phone, "+447944307250", "and so does the learned phone");
  assert.equal(row?.company, "Analytical Ltd");
});

test("an UNPINNED field still tracks the store — pinning must not freeze the whole row", async () => {
  // The other half. If the pin were applied to everything regardless, the
  // contact record would stop following the store entirely and go stale, which
  // is a worse failure than the one being fixed and would look identical from
  // the outside.
  const { upsertContacts } = await import("@/lib/woo/contacts");

  // Learn ONLY a phone, so the postal columns are untouched and unpinned.
  await mod.learnContactFromDraft(KEY, { phone: "+447944307250" });
  await upsertContacts([storeBilling()]);

  const row = await contactRow();
  assert.equal(row?.phone, "+447944307250", "the pinned phone is kept");
  assert.equal(row?.address1, "99 Store Lane", "the unpinned address follows the store");
  assert.equal(row?.city, "Storeville");
});

test("learning does not un-pin what somebody pinned before", async () => {
  // Additive, because these arrive one edit at a time. A rep correcting a phone
  // by hand last week must not have that protection dropped by an address
  // learned today.
  await pg.query(
    `INSERT INTO customer_contact (customer_key, phone, manual_fields)
     VALUES ($1, '+440000000000', ARRAY['phone'])`,
    [KEY],
  );
  await mod.learnContactFromDraft(KEY, FULL);
  const row = await contactRow();
  assert.ok(row?.manual_fields?.includes("phone"), "the earlier pin survives");
  assert.ok(row?.manual_fields?.includes("address1"), "and the new one is added");
  assert.equal(row?.phone, "+440000000000", "their corrected phone is not overwritten");
});

test("a country that isn't a 2-letter code is never learned", async () => {
  // WooCommerce rejects a country NAME on an order, so storing one would poison
  // every future quote built from this record.
  await mod.learnContactFromDraft(KEY, { address_1: "9 New Street", country: "United Kingdom" });
  const row = await contactRow();
  assert.equal(row?.address1, "9 New Street");
  assert.equal(row?.country, null, "the unusable country is dropped, not stored");
});

test("nothing to learn writes nothing at all", async () => {
  // Every draft save with an address goes through here. A no-op must not create
  // an empty contact row for a customer who doesn't exist, or churn updated_at.
  assert.deepEqual((await mod.learnContactFromDraft(KEY, {})).learned, []);
  assert.deepEqual((await mod.learnContactFromDraft(KEY, { address_1: "   " })).learned, []);
  assert.deepEqual((await mod.learnContactFromDraft(KEY, null)).learned, []);
  assert.deepEqual((await mod.learnContactFromDraft("", FULL)).learned, []);
  assert.deepEqual((await mod.learnContactFromDraft(null, FULL)).learned, []);
  assert.equal(await contactRow(), null, "no row was created");
});

test("the key is matched case-insensitively, as everywhere else", async () => {
  await mod.learnContactFromDraft("ADA@Example.COM ", FULL);
  assert.ok(await contactRow(), "found under the normalised key");
});

test("names are NOT learned here", () => {
  // They live on customer_metrics, where a store-sourced name is not editable in
  // the app at all. Writing one here would be a second, hidden way to change
  // something the profile page deliberately refuses to change.
  const src = readFileSync(join(process.cwd(), "src/lib/crm/contact-learn.ts"), "utf8");
  const map = src.slice(src.indexOf("const LEARNABLE"), src.indexOf("type DraftKey"));
  assert.doesNotMatch(map, /first_name|last_name/, "identity names must not be in the learnable map");
});

test("A FAILED LEARN NEVER COSTS THE OPERATOR THEIR EDIT — but is not silent", () => {
  // The draft save is the thing that matters. It is also the shape that hides
  // bugs: a blanket `.catch(() => {})` would leave addresses quietly not
  // sticking for as long as nobody happened to notice.
  const src = readFileSync(join(process.cwd(), "src/app/api/orders/drafts/[id]/route.ts"), "utf8");
  assert.match(src, /learnContactFromDraft/, "the save path must attempt it");
  const block = src.slice(src.indexOf("let learned"), src.indexOf("await audit("));
  assert.match(block, /try \{/, "wrapped, so it cannot fail the save");
  assert.match(block, /console\.error/, "…and logged, not swallowed");
});

/* ------------------------------------------------------------------ */
/* The pin expression itself — it was broken, in the live code path    */
/* ------------------------------------------------------------------ */

test("PINNING WORKS AT ALL — one field, and several", async () => {
  // Found by probing the copy of this expression that already existed in the
  // contact profile route. It was written `${fields}::text[]`, which does not
  // bind an array: drizzle expands a JS array to one parameter each, Postgres
  // reads `($1, $2)::text[]` as a RECORD and refuses the statement. So SAVING A
  // PHONE OR COMPANY ON A CONTACT FAILED OUTRIGHT — a live bug, found only
  // because this feature needed the same expression and it blew up here first.
  const { getDb } = await import("@/db");
  const { customerContact } = await import("@/db/schema");
  const db = await getDb();

  for (const fields of [["phone"], ["phone", "company", "address1"]]) {
    await pg.query(`DELETE FROM customer_contact WHERE customer_key = $1`, [KEY]);
    await db.insert(customerContact).values({ customerKey: KEY, phone: "1", manualFields: ["name"] });
    // The ON CONFLICT branch is where the expression is actually evaluated.
    await db
      .insert(customerContact)
      .values({ customerKey: KEY, phone: "2" })
      .onConflictDoUpdate({
        target: customerContact.customerKey,
        set: { phone: "2", manualFields: mod.pinnedFieldsSql(customerContact.manualFields, fields) },
      });
    const row = await contactRow();
    for (const f of fields) assert.ok(row?.manual_fields?.includes(f), `${f} pinned (${fields.length} field case)`);
    assert.ok(row?.manual_fields?.includes("name"), "and what was already pinned survives");
  }
});

test("the profile route uses the shared expression, not a second copy of it", () => {
  // Two copies is how the broken one survived: the working version lived here
  // and the failing one lived in a route nobody re-read.
  const src = readFileSync(join(process.cwd(), "src/app/api/customers/[key]/profile/route.ts"), "utf8");
  assert.match(src, /pinnedFieldsSql\(/, "must call the shared helper");
  assert.doesNotMatch(src, /array_agg\(DISTINCT f\)/, "must not restate the expression");
});

test("BOTH save paths learn — the first save of a new draft is the case that matters", () => {
  // It was wired into PATCH only. A brand-new quote for a customer with nothing
  // on file saves through POST, so the exact situation the feature was built for
  // — type the address once, don't retype it next time — still lost it.
  for (const route of ["src/app/api/orders/drafts/route.ts", "src/app/api/orders/drafts/[id]/route.ts"]) {
    const src = readFileSync(join(process.cwd(), route), "utf8");
    assert.match(src, /learnContactFromDraft\(/, `${route} must learn the address`);
    const block = src.slice(src.indexOf("let learned"), src.indexOf("await audit("));
    assert.match(block, /try \{/, `${route}: wrapped so it cannot fail the save`);
    assert.match(block, /console\.error/, `${route}: logged, not swallowed`);
  }
});

test("RETARGETING A QUOTE MUST NOT FILE ONE PERSON'S ADDRESS AGAINST ANOTHER", () => {
  // Clear the email, type a different customer's, save. The previous customer's
  // address is still sitting in the form. "Only fills blanks" is no protection
  // at all here — the new customer's blanks are exactly what would be filled,
  // with the wrong address, pinned against the store sync.
  const src = readFileSync(join(process.cwd(), "src/app/api/orders/drafts/[id]/route.ts"), "utf8");
  const block = src.slice(src.indexOf("let learned"), src.indexOf("await audit("));
  assert.match(block, /switchedCustomer/, "the save must notice the customer changed");
  assert.match(
    block,
    /if \(switchedCustomer\) \{/,
    "and skip learning on that save — anything prefixed to this condition disables it",
  );
});
