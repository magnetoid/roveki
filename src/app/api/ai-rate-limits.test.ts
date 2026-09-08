// → src/app/api/ai-rate-limits.test.ts (audit #8)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * REGRESSION (#8): three routes that make an LLM call lacked aiRateLimit, so any
 * authenticated user could drive unbounded gateway/token spend. Every AI route
 * must rate-limit per user.
 */

const ROUTES = [
  "src/app/api/dashboard/plan/route.ts",
  "src/app/api/calls/[id]/analyze/route.ts",
  "src/app/api/insights/narrative/route.ts",
];

for (const route of ROUTES) {
  test(`${route} rate-limits its LLM call`, () => {
    const src = readFileSync(route, "utf8");
    assert.match(src, /aiRateLimit\(\s*user\.id/, "calls aiRateLimit(user.id, …)");
    assert.match(src, /if \(limited\) return limited/, "returns the limiter response");
  });
}
