import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { classifyConsentKeyword, contactReasonMessage } from "./consent";

describe("classifyConsentKeyword", () => {
  it("classifies a bare opt-out keyword (any case / surrounding whitespace)", () => {
    for (const w of ["STOP", "stop", "  Stop  ", "unsubscribe", "CANCEL", "quit", "optout", "stopall", "end"]) {
      assert.equal(classifyConsentKeyword(w), "opt_out", w);
    }
  });

  it("classifies opt-in keywords", () => {
    for (const w of ["START", "start", "unstop", "optin"]) {
      assert.equal(classifyConsentKeyword(w), "opt_in", w);
    }
  });

  it("does NOT opt out a sentence that merely contains 'stop'", () => {
    assert.equal(classifyConsentKeyword("stop by our clinic"), null);
    assert.equal(classifyConsentKeyword("please don't stop emailing me"), null);
  });

  it("ignores punctuation around a lone keyword", () => {
    assert.equal(classifyConsentKeyword("STOP!"), "opt_out");
    assert.equal(classifyConsentKeyword("Stop."), "opt_out");
  });

  it("returns null for empty / non-keyword input", () => {
    assert.equal(classifyConsentKeyword(""), null);
    assert.equal(classifyConsentKeyword("   "), null);
    assert.equal(classifyConsentKeyword("hello there"), null);
  });
});

describe("contactReasonMessage", () => {
  it("explains an email unsubscribe", () => {
    assert.match(contactReasonMessage("unsubscribed"), /unsubscribed from email/i);
  });
  it("explains a do-not-contact tag", () => {
    assert.match(contactReasonMessage("do_not_contact"), /do not contact/i);
  });
});
