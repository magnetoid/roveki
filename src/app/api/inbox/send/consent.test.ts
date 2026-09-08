// → src/app/api/inbox/send/consent.test.ts (audit #13)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * REGRESSION (#13): the inbox send route resolved consent to a SINGLE key,
 * preferring customerKey and ignoring a differently-typed `to`. A reply addressed
 * to a different recipient than the conversation's customer was gated only on the
 * customer, bypassing the typed recipient's do-not-contact/unsubscribe state. The
 * handler must check consent for BOTH the customer AND the actual typed recipient.
 */

const SRC = readFileSync("src/app/api/inbox/send/route.ts", "utf8");

test("inbox send checks consent for both the customer and the typed recipient", () => {
  assert.match(SRC, /const consentKeys = new Set/, "collects a set of consent keys");
  assert.match(SRC, /resolveConsentKey\(channel, null,/, "resolves the TYPED recipient's key too");
  assert.match(SRC, /for \(const key of consentKeys\)/, "gates on every collected key");
  // The old single-key shortcut must be gone.
  assert.doesNotMatch(SRC, /const consentKey = await resolveConsentKey\(channel, customerKey,/, "no single-key gate remains");
});
