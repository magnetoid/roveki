import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * Pre-filling a new order's address from what the store already knows.
 *
 * The address decides which tax rules WooCommerce applies, so getting it wrong
 * is not cosmetic — an order quoted against the store's base address can be
 * charged differently at checkout. These tests pin where each field is allowed
 * to come from, and that a merged customer's history counts.
 */
let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let mod: typeof import("./order-address");

const KEY = "ada@example.com";

async function order(
  id: number,
  email: string,
  date: string,
  shipping: Record<string, string> | null,
  currency = "GBP",
) {
  await pg.query(
    `INSERT INTO woo_orders (id, email_normalized, date_created, currency, shipping, total)
     VALUES ($1, $2, $3, $4, $5, 10)`,
    [id, email, date, currency, shipping ? JSON.stringify(shipping) : null],
  );
}

async function contact(key: string, fields: Record<string, string>) {
  const cols = Object.keys(fields);
  const values = cols.map((c) => fields[c]);
  await pg.query(
    `INSERT INTO customer_contact (customer_key, ${cols.join(", ")})
     VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(", ")})`,
    [key, ...values],
  );
}

before(async () => {
  ({ pg } = await installTestDb());
  mod = await import("./order-address");
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("a customer who never ordered yields nothing, not a crash", async () => {
  const d = await mod.customerOrderDefaults("nobody@example.com");
  assert.equal(d.address, null);
  assert.equal(d.currency, null);
  assert.equal(d.companyName, null);
});

test("the latest order's shipping address is used, and its currency", async () => {
  await order(1, KEY, "2026-01-01T00:00:00Z", { address_1: "1 Old Road", city: "Leeds", postcode: "LS1 1AA", country: "GB" });
  await order(2, KEY, "2026-06-01T00:00:00Z", { address_1: "9 New Street", city: "York", postcode: "YO1 9ZZ", country: "GB" }, "EUR");

  const d = await mod.customerOrderDefaults(KEY);
  assert.equal(d.address?.address_1, "9 New Street", "newest order wins");
  assert.equal(d.address?.postcode, "YO1 9ZZ");
  assert.equal(d.currency, "EUR", "a new order should default to the currency they last paid in");
});

test("the contact row fills fields the shipping address does not carry", async () => {
  // Woo shipping objects routinely have no phone; the courier needs one, and the
  // contact row is where it lives. Taking either object wholesale would lose it.
  await order(1, KEY, "2026-06-01T00:00:00Z", { address_1: "9 New Street", postcode: "YO1 9ZZ", country: "GB" });
  await contact(KEY, { phone: "07700 900123", company: "Ada's Clinic", city: "York" });

  const d = await mod.customerOrderDefaults(KEY);
  assert.equal(d.address?.address_1, "9 New Street", "shipping still wins where it has a value");
  assert.equal(d.address?.phone, "07700 900123", "phone recovered from the contact row");
  assert.equal(d.address?.city, "York", "city recovered from the contact row");
  assert.equal(d.companyName, "Ada's Clinic");
});

test("with no order address at all, the billing contact row is the address", async () => {
  // A digital-only store never collects shipping. Falling back to billing is the
  // difference between a tax-correct quote and one against the store's base.
  await order(1, KEY, "2026-06-01T00:00:00Z", null);
  await contact(KEY, { address1: "4 Billing Lane", city: "Bath", postcode: "BA1 2XY", country: "GB" });

  const d = await mod.customerOrderDefaults(KEY);
  assert.equal(d.address?.address_1, "4 Billing Lane");
  assert.equal(d.address?.postcode, "BA1 2XY");
});

test("an older order supplies the address when the newest has none", async () => {
  await order(1, KEY, "2026-01-01T00:00:00Z", { address_1: "1 Old Road", postcode: "LS1 1AA", country: "GB" });
  await order(2, KEY, "2026-06-01T00:00:00Z", null, "EUR");

  const d = await mod.customerOrderDefaults(KEY);
  assert.equal(d.address?.address_1, "1 Old Road", "look past an address-less newest order");
  assert.equal(d.currency, "EUR", "but the currency still comes from the newest");
});

test("a country on its own is not an address — but the NAME still survives", async () => {
  // Woo defaults a country onto every order. Accepting that as an address would
  // tell the operator the tax basis is set when nothing useful was filled in, so
  // the postal fields are still all-or-nothing.
  //
  // What changed: they no longer take the person down with them. This test used
  // to assert `address === null` outright, which is exactly the behaviour that
  // was reported as a bug — see the identity tests below.
  //
  // The name is seeded on `customer_metrics`, which is where names actually come
  // from — the order-shipping subquery only considers orders that HAVE an
  // address_1, so a name riding on an address-less order was never a source.
  await order(1, KEY, "2026-06-01T00:00:00Z", { country: "GB" });
  await pg.query(`INSERT INTO customer_metrics (customer_key, first_name) VALUES ($1, 'Ada')`, [KEY]);
  const d = await mod.customerOrderDefaults(KEY);
  assert.equal(d.address?.first_name, "Ada", "who they are is known and is not a tax basis");
  assert.equal(d.address?.country, undefined, "…but a bare country is not an address");
  assert.equal(d.address?.address_1, undefined);
  assert.equal(d.currency, "GBP", "currency is still known");
});

/* ------------------------------------------------------------------ */
/* WHO they are is not WHERE the parcel goes                           */
/* ------------------------------------------------------------------ */

test("A CUSTOMER WITH NO STREET ADDRESS STILL ARRIVES WITH THEIR NAME AND PHONE", async () => {
  // Reported from the quote editor: "when I add my mail in the modal and go to
  // the next screen, data should be populated about me as customer." It wasn't.
  //
  // The customer had a first name, a last name, a company and a phone number on
  // file — and no street address, because they had never had anything shipped.
  // The postal check failed, and the code threw away the ENTIRE object, identity
  // included, so the quote opened completely blank and the operator retyped
  // facts the CRM was already holding.
  await contact(KEY, { phone: "+381638215827", company: "Imba" });
  await pg.query(
    `INSERT INTO customer_metrics (customer_key, first_name, last_name) VALUES ($1, 'Marko', 'Tiosavljevic')`,
    [KEY],
  );
  const d = await mod.customerOrderDefaults(KEY);
  assert.ok(d.address, "an address object must come back at all");
  assert.equal(d.address?.first_name, "Marko");
  assert.equal(d.address?.last_name, "Tiosavljevic");
  assert.equal(d.address?.phone, "+381638215827", "couriers ask for this");
  assert.equal(d.address?.company, "Imba");
  // And the postal half is still honestly absent rather than half-filled.
  assert.equal(d.address?.address_1, undefined);
  assert.equal(d.address?.city, undefined);
});

test("a customer with NOTHING on file still yields nothing", async () => {
  // The other half. Returning an empty object would make every brand-new
  // customer look like a known one, and `prefilledAddress: true` would be
  // recorded in the audit for a draft where nothing was filled.
  await order(1, KEY, "2026-06-01T00:00:00Z", null);
  const d = await mod.customerOrderDefaults(KEY);
  assert.equal(d.address, null);
});

test("an unusable postal address never leaks a partial one", async () => {
  // A contact holding only a county and a country — no street, no town, no
  // postcode — must not produce an address that looks filled in. The tax basis
  // rule is unchanged; only identity was ever wrongly caught by it.
  await contact(KEY, { state: "Cheshire", country: "GB" });
  await pg.query(`INSERT INTO customer_metrics (customer_key, first_name) VALUES ($1, 'Ada')`, [KEY]);
  const d = await mod.customerOrderDefaults(KEY);
  assert.equal(d.address?.first_name, "Ada");
  assert.equal(d.address?.state, undefined, "a county alone is not an address");
  assert.equal(d.address?.country, undefined);
});

test("a country NAME is dropped rather than sent to WooCommerce", async () => {
  // The store may hold "United Kingdom"; Woo wants alpha-2 and rejects the rest,
  // which would fail the whole create-order command.
  await order(1, KEY, "2026-06-01T00:00:00Z", { address_1: "9 New Street", postcode: "YO1 9ZZ", country: "United Kingdom" });
  const d = await mod.customerOrderDefaults(KEY);
  assert.equal(d.address?.address_1, "9 New Street");
  assert.equal(d.address?.country, undefined, "an unusable country is omitted, not passed through");
});

test("a merged customer's address is found under their old key", async () => {
  // The store keeps re-importing the duplicate's orders under the old email
  // forever, so the survivor's most recent address can sit on a row that a plain
  // equality filter would never see.
  await order(1, "old@example.com", "2026-06-01T00:00:00Z", { address_1: "22 Merged Way", postcode: "M1 2AA", country: "GB" });
  await pg.query(`INSERT INTO customer_aliases (old_key, new_key) VALUES ($1, $2)`, ["old@example.com", KEY]);

  const d = await mod.customerOrderDefaults(KEY);
  assert.equal(d.address?.address_1, "22 Merged Way", "merged history counts");
});

test("the lookup is case-insensitive on the key", async () => {
  await order(1, KEY, "2026-06-01T00:00:00Z", { address_1: "9 New Street", postcode: "YO1 9ZZ", country: "GB" });
  const d = await mod.customerOrderDefaults("  Ada@Example.COM  ");
  assert.equal(d.address?.address_1, "9 New Street");
});
