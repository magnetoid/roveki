// → src/app/api/segments/generate/gate.test.ts (audit #29)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * REGRESSION (#29): the AI segment-generate route used a bare requireUser(), so
 * the commerce-blind `support` role could run it — an AI-cost + customer-data
 * operation every SIBLING segment route gates at salesUp. It must use the same
 * salesUp gate.
 */

const SRC = readFileSync("src/app/api/segments/generate/route.ts", "utf8");

test("segments/generate is gated at salesUp, not a bare requireUser", () => {
  assert.match(SRC, /requireRole\(\s*\.\.\.ROLE_SETS\.salesUp\s*\)/, "gated with ROLE_SETS.salesUp");
  assert.doesNotMatch(SRC, /await requireUser\(\)/, "no bare requireUser gate remains");
});
