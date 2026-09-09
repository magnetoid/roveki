import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { domainFromWebsite, extractEmails } from "./enrich";

describe("domainFromWebsite", () => {
  it("strips www and lowercases", () => {
    assert.equal(domainFromWebsite("https://www.Example-Clinic.co.uk/about"), "example-clinic.co.uk");
  });
  it("keeps non-www subdomains", () => {
    assert.equal(domainFromWebsite("https://shop.example.com"), "shop.example.com");
  });
  it("rejects unparseable / dotless hosts", () => {
    assert.equal(domainFromWebsite("not a url"), null);
    assert.equal(domainFromWebsite("http://localhost"), null);
    assert.equal(domainFromWebsite(null), null);
    assert.equal(domainFromWebsite(""), null);
  });
});

describe("extractEmails", () => {
  it("finds and dedups emails case-insensitively", () => {
    const html = `<a href="mailto:Info@Clinic.com">Info@clinic.com</a> or hello@clinic.com`;
    assert.deepEqual(extractEmails(html).sort(), ["hello@clinic.com", "info@clinic.com"]);
  });
  it("drops asset filenames and tracker noise that look like emails", () => {
    const html = `logo@2x.png icon@site.svg real@business.org err@o123.ingest.sentry.io x@example.com u@x.wixpress.com`;
    const emails = extractEmails(html);
    assert.deepEqual(emails, ["real@business.org"]);
  });
  it("caps the list at 10", () => {
    const html = Array.from({ length: 20 }, (_, i) => `person${i}@firm.com`).join(" ");
    assert.equal(extractEmails(html).length, 10);
  });
});
