import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizePhoneE164 } from "./validate";

describe("normalizePhoneE164", () => {
  it("accepts E.164 and keeps the plus", () => {
    assert.equal(normalizePhoneE164("+447700900123"), "+447700900123");
  });
  it("strips spaces, dashes, dots and parentheses", () => {
    assert.equal(normalizePhoneE164("+44 (0770) 090-01.23"), "+4407700900123");
  });
  it("prefixes a plus when missing (bare country-code digits)", () => {
    assert.equal(normalizePhoneE164("447700900123"), "+447700900123");
  });
  it("expands a UK-local 0-prefixed number to +44", () => {
    assert.equal(normalizePhoneE164("07700900123"), "+447700900123");
  });
  it("expands a 00 international prefix", () => {
    assert.equal(normalizePhoneE164("00447700900123"), "+447700900123");
  });
  it("rejects junk, letters and too-short/long numbers", () => {
    assert.equal(normalizePhoneE164("call me"), null);
    assert.equal(normalizePhoneE164("+44abc123"), null);
    assert.equal(normalizePhoneE164("12345"), null);
    assert.equal(normalizePhoneE164("+12345678901234567890"), null);
    assert.equal(normalizePhoneE164(""), null);
  });
});
