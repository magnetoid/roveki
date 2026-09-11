import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveShippingAddress, formatAddressLine } from "./shipping-address";
import type { ProfileContact } from "./customer-profile";

const fallback: ProfileContact = {
  phone: "0115 000", company: "Old Clinic", address1: "1 Old St",
  address2: null, city: "Nottingham", state: null, postcode: "NG1 1AA", country: "GB",
};

test("normalises a Woo shipping JSONB (snake_case keys) into ProfileContact shape", () => {
  const shipping = {
    company: "Bright Skin Clinic", address_1: "10 New Road", address_2: "Unit 4",
    city: "London", state: "", postcode: "EC1 2AB", country: "GB", phone: "020 7000",
  };
  const r = resolveShippingAddress(shipping, fallback)!;
  assert.equal(r.company, "Bright Skin Clinic");
  assert.equal(r.address1, "10 New Road");
  assert.equal(r.address2, "Unit 4");
  assert.equal(r.city, "London");
  assert.equal(r.postcode, "EC1 2AB");
  assert.equal(r.country, "GB");
  assert.equal(r.state, null); // empty string normalised to null
});

test("falls back to customer_contact when shipping is null/empty", () => {
  assert.equal(resolveShippingAddress(null, fallback), fallback);
  assert.equal(resolveShippingAddress({}, fallback), fallback);
  assert.equal(resolveShippingAddress({ address_1: "", city: "" }, fallback), fallback);
});

test("returns null when neither shipping nor fallback has anything", () => {
  assert.equal(resolveShippingAddress(null, null), null);
});

test("formatAddressLine joins present parts and skips blanks", () => {
  assert.equal(
    formatAddressLine({ phone: null, company: null, address1: "10 New Road", address2: null, city: "London", state: null, postcode: "EC1 2AB", country: "GB" }),
    "10 New Road, London EC1 2AB, GB",
  );
  assert.equal(formatAddressLine(null), "");
});

test("formatAddressLine city-only and postcode-only don't leak a stray space", () => {
  const base = { phone: null, company: null, address1: null, address2: null, state: null, country: null };
  assert.equal(formatAddressLine({ ...base, city: "Leeds", postcode: null }), "Leeds");
  assert.equal(formatAddressLine({ ...base, city: null, postcode: "LS1 4DY" }), "LS1 4DY");
});

test("formatAddressLine returns '' when every field is empty", () => {
  assert.equal(
    formatAddressLine({ phone: null, company: null, address1: null, address2: null, city: null, state: null, postcode: null, country: null }),
    "",
  );
});

test("formatAddressLine with only a country yields just the country", () => {
  assert.equal(
    formatAddressLine({ phone: null, company: null, address1: null, address2: null, city: null, state: null, postcode: null, country: "GB" }),
    "GB",
  );
});
