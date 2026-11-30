import { test } from "node:test";
import assert from "node:assert/strict";
import { companyHref } from "./company-links";

/**
 * A company name on an order, a deal or a contact links to that company's page
 * — but only while the Companies plugin is on. With it off the page behind the
 * link is a "plugin is turned off" card, so the name has to fall back to plain
 * text rather than advertise somewhere the user cannot go.
 */

test("links to the company's page while Companies is on", () => {
  assert.equal(companyHref("Harley St Clinic", true), "/companies/Harley%20St%20Clinic");
});

test("returns no link while Companies is off", () => {
  assert.equal(companyHref("Harley St Clinic", false), null);
});

test("returns no link for a blank or missing name", () => {
  assert.equal(companyHref("  ", true), null);
  assert.equal(companyHref("", true), null);
  assert.equal(companyHref(null, true), null);
  assert.equal(companyHref(undefined, true), null);
});

test("keeps a slash inside a name in one encoded segment-safe link", () => {
  // Company names really do contain "/" ("C/o Simon Henry"); the detail route
  // is a catch-all, and the existing links encode the whole name in one piece.
  assert.equal(companyHref("C/o Simon Henry", true), "/companies/C%2Fo%20Simon%20Henry");
});
