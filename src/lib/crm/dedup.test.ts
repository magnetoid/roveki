import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeCompanyName } from "./dedup";

describe("normalizeCompanyName", () => {
  it("ignores case, punctuation and whitespace", () => {
    assert.equal(normalizeCompanyName("  ACME—Skin  Care! "), normalizeCompanyName("acme skin care"));
  });

  it("ignores legal suffixes", () => {
    const base = normalizeCompanyName("Acme Skincare");
    assert.equal(normalizeCompanyName("Acme Skincare Ltd"), base);
    assert.equal(normalizeCompanyName("Acme Skincare Limited"), base);
    assert.equal(normalizeCompanyName("ACME SKINCARE PLC."), base);
  });

  it("treats & and 'and' the same", () => {
    assert.equal(normalizeCompanyName("Skin & Glow"), normalizeCompanyName("Skin and Glow"));
  });

  it("keeps genuinely different names apart", () => {
    assert.notEqual(normalizeCompanyName("Acme Skincare"), normalizeCompanyName("Acme Dental"));
  });
});
