import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fillBlanks, contactDisplayName, formatAddressLine, formatPhones } from "./prefill";

/**
 * Typing a customer's email into a quote fills the delivery address the CRM has
 * held since their first order. The saving is real — it was being re-typed every
 * time, or left blank — but the whole thing is only safe because of one rule:
 *
 *   A FIELD THE OPERATOR HAS TYPED INTO IS NEVER TOUCHED.
 *
 * The operator may be shipping to a different address on purpose, or correcting
 * exactly the stale one the store has on file. Replacing what someone just typed
 * is worse than filling nothing: it is silent, it looks like their own input,
 * and the result is a parcel that goes to the wrong place.
 */

const FIELDS = [
  { key: "first_name", label: "First name" },
  { key: "last_name", label: "Last name" },
  { key: "address_1", label: "Address" },
  { key: "city", label: "Town / city" },
  { key: "postcode", label: "Postcode" },
  { key: "phone", label: "Phone" },
] as const;

const blank = () => Object.fromEntries(FIELDS.map((f) => [f.key, ""])) as Record<string, string>;

const SAVED = {
  first_name: "Alice",
  last_name: "Park",
  address_1: "12 Harley Street",
  city: "London",
  postcode: "W1G 9QD",
  phone: "020 7946 0100",
};

test("an empty form is filled from the account, and says what it filled", () => {
  const { next, filled } = fillBlanks(blank(), SAVED, FIELDS);
  assert.equal(next.address_1, "12 Harley Street");
  assert.equal(next.postcode, "W1G 9QD");
  assert.equal(filled.length, 6);
  assert.ok(filled.includes("postcode"), "the labels are what the operator is told");
});

test("THE RULE: anything already typed is left exactly alone", () => {
  // The operator is sending this one to the customer's second clinic. Their
  // account address must not overwrite it.
  const typed = { ...blank(), address_1: "3 Beaumont Mews", city: "Manchester", postcode: "M1 4BT" };
  const { next, filled } = fillBlanks(typed, SAVED, FIELDS);

  assert.equal(next.address_1, "3 Beaumont Mews", "typed address survives");
  assert.equal(next.city, "Manchester");
  assert.equal(next.postcode, "M1 4BT");
  // The blanks around it are still filled — the feature still works.
  assert.equal(next.first_name, "Alice");
  assert.equal(next.phone, "020 7946 0100");
  assert.deepEqual(filled.sort(), ["first name", "last name", "phone"], "only the blanks are reported");
});

test("a fully-typed form is untouched and announces nothing", () => {
  const typed = Object.fromEntries(FIELDS.map((f) => [f.key, "x"])) as Record<string, string>;
  const { next, filled } = fillBlanks(typed, SAVED, FIELDS);
  assert.deepEqual(next, typed);
  assert.deepEqual(filled, [], "no message when nothing changed — a no-op must stay quiet");
});

test("whitespace: blank on the form is fillable, blank on the account is not", () => {
  // A stray space is not work worth protecting…
  const { next } = fillBlanks({ ...blank(), city: "   " }, SAVED, FIELDS);
  assert.equal(next.city, "London");

  // …but a stored value that is only whitespace must not overwrite a blank with
  // nothing and then claim it filled something.
  const r = fillBlanks(blank(), { ...SAVED, phone: "   " }, FIELDS);
  assert.equal(r.next.phone, "");
  assert.ok(!r.filled.includes("phone"));
});

test("a customer with no saved details changes nothing", () => {
  const r = fillBlanks(blank(), {}, FIELDS);
  assert.deepEqual(r.filled, []);
  assert.deepEqual(r.next, blank());

  // Nulls and undefined from the API are absence, not values.
  const r2 = fillBlanks(blank(), { address_1: null, city: undefined, phone: "" }, FIELDS);
  assert.deepEqual(r2.filled, []);
});

test("the input is not mutated — the caller's state object is its own", () => {
  // setAddr((prev) => …) must receive a NEW object or React will not re-render.
  const before = blank();
  const { next } = fillBlanks(before, SAVED, FIELDS);
  assert.notEqual(next, before);
  assert.equal(before.address_1, "", "the original is untouched");
});

/* ------------------------------------------------------------------ */
/* The identity banner above the email box                             */
/* ------------------------------------------------------------------ */

test("the banner names the person", () => {
  assert.equal(contactDisplayName(SAVED), "Alice Park");
  assert.equal(contactDisplayName({ first_name: "Alice", last_name: "" }), "Alice", "half a name is still a name");
  assert.equal(contactDisplayName({ first_name: "  ", last_name: null }), null, "whitespace is not a name");
});

test("a trade account with no personal name falls back to the company", () => {
  // Otherwise the biggest text on the card reads as an empty lookup for exactly
  // the accounts most likely to be ordering.
  assert.equal(contactDisplayName({ company: "Harley Aesthetics Ltd" }), "Harley Aesthetics Ltd");
  // A personal name still wins when both are held.
  assert.equal(contactDisplayName({ first_name: "Alice", company: "Harley Aesthetics Ltd" }), "Alice");
});

test("the address reads as one line, in postal order, skipping what's missing", () => {
  assert.equal(
    formatAddressLine({ ...SAVED, address_2: "Floor 3", country: "GB" }),
    "12 Harley Street, Floor 3, London, W1G 9QD, GB",
  );
  // No empty ", ," gaps for the fields this customer never gave.
  assert.equal(formatAddressLine({ address_1: "12 Harley Street", city: "London" }), "12 Harley Street, London");
});

test("an account with nothing on file returns null, not an empty-looking string", () => {
  // The banner renders "No address on their account yet" from null. An empty
  // string would render as a blank line that looks like a rendering fault.
  assert.equal(formatAddressLine({}), null);
  assert.equal(formatAddressLine({ address_1: "  ", city: null, postcode: undefined }), null);
});

test("the banner ignores the phone — it is an ADDRESS line", () => {
  // phone is prefilled into the form but must not appear in the postal line.
  assert.equal(formatAddressLine({ phone: "020 7946 0100" }), null);
});

/* ------------------------------------------------------------------ */
/* Phones on the identity header (feedback #30, #31)                   */
/* ------------------------------------------------------------------ */

test("the account's phone numbers reach the header", () => {
  // Asked for twice and shipped neither time: the quote editor named the
  // customer and gave their address, with no way to ring them.
  assert.equal(formatPhones({ phone: "01204 555123" }), "01204 555123");
  assert.equal(formatPhones({ phone: "01204 555123", mobile: "07700 900999" }), "01204 555123 · 07700 900999");
});

test("the same number written two ways is ONE number", () => {
  // "07700 900123" and "+447700900123" are the same line. Listing both reads as
  // two contacts to try, and the second one wastes a call.
  assert.equal(formatPhones({ phone: "07700 900123", mobile: "+44 7700 900123" }), "07700 900123");
  assert.equal(formatPhones({ phone: "(01204) 555-123", mobile: "01204555123" }), "(01204) 555-123");
  // …but genuinely different numbers both survive.
  const two = formatPhones({ phone: "01204 555123", mobile: "07700 900999" });
  assert.equal(two?.split(" · ").length, 2);
});

test("no phone on file is null, never an empty-looking string", () => {
  // The header prints a sentence when this is null. Returning "" would render a
  // blank line, which reads as a value that failed to load rather than as an
  // absent one.
  assert.equal(formatPhones({}), null);
  assert.equal(formatPhones({ phone: "   " }), null);
  assert.equal(formatPhones({ phone: null, mobile: undefined }), null);
  // A "number" with no digits at all is not a number.
  assert.equal(formatPhones({ phone: "n/a" }), null);
});

test("the header reads the ACCOUNT, so the helpers never touch the form's fields", () => {
  // The rule the whole block depends on. If these read the editable address
  // fields they would agree with whatever was typed and confirm nothing — an
  // email typo would show the operator their own keystrokes back.
  const src = readFileSync(join(process.cwd(), "src/lib/orders/prefill.ts"), "utf8");
  const header = src.slice(src.indexOf("export function contactDisplayName"));
  assert.doesNotMatch(header, /\baddr\b|useState|current\[/, "these take a contact, never the form state");
});
