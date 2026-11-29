import { test } from "node:test";
import assert from "node:assert/strict";
import { describeAiError } from "./ai-errors";

/**
 * The AI chat was putting the provider's raw failure straight on screen. What a
 * user actually saw, verbatim:
 *
 *   "Failed after 3 attempts. Last error: Free tier requests on this model are
 *    rate-limited. Upgrade to paid credits at https://vercel.com/d?to=%2F%5B..."
 *
 * — an SDK retry wrapper, someone else's billing copy, and a percent-encoded
 * URL, inside a conversation. It doesn't say which account, who can fix it, or
 * that the rest of the app is fine.
 *
 * The distinction that matters most is quota vs rate limit: waiting fixes one
 * and never fixes the other, so telling someone to "try again in a minute" when
 * the account is out of credit sends them round a loop indefinitely.
 */

test("the exact error the AI chat showed becomes an actionable sentence", () => {
  const r = describeAiError(
    new Error(
      "Failed after 3 attempts. Last error: Free tier requests on this model are rate-limited. Upgrade to paid credits at https://vercel.com/d?to=%2F%5Bteam%5D%2F%7E%2Fai%3Fmodal%3Dtop-up for unrestricted access.",
    ),
  );
  assert.equal(r.kind, "quota");
  assert.equal(r.needsAdmin, true, "waiting will never fix this — someone has to top the account up");
  assert.match(r.message, /credit/i);
  assert.doesNotMatch(r.message, /vercel\.com/, "no raw provider URL");
  assert.doesNotMatch(r.message, /Failed after 3 attempts/, "no SDK retry wrapper");
});

test("quota is not confused with a plain rate limit", () => {
  // Both say "rate-limited". Only one is fixed by waiting, and telling someone
  // to wait when the account is empty sends them round a loop forever.
  const quota = describeAiError(new Error("Free tier requests are rate-limited. Upgrade to paid credits."));
  const rate = describeAiError(new Error("429 Too Many Requests"));
  assert.equal(quota.kind, "quota");
  assert.equal(rate.kind, "rate");
  assert.equal(rate.needsAdmin, false);
  assert.match(rate.message, /minute|again/i);
});

test("a bad key points at the setting that holds it", () => {
  const r = describeAiError(new Error("401 Unauthorized: invalid api key"));
  assert.equal(r.kind, "auth");
  assert.equal(r.needsAdmin, true);
  assert.match(r.message, /Settings/);
});

test("nested causes are read, not just the top-level message", () => {
  // The AI SDK wraps the real failure in a RetryError, so the useful text is
  // one or two `cause` hops down. Reading only the surface would classify every
  // one of these as "unknown".
  const inner = new Error("insufficient_quota: your account has no credits");
  const outer = new Error("Failed after 3 attempts.");
  (outer as Error & { cause?: unknown }).cause = inner;
  assert.equal(describeAiError(outer).kind, "quota");
});

test("an unrecognised failure still gets a sentence, never a dump", () => {
  const r = describeAiError(new Error("ECONNREFUSED 10.0.0.1:443 while doing something obscure"));
  assert.doesNotMatch(r.message, /ECONNREFUSED/, "the raw text never reaches the user");
  assert.ok(r.message.length > 20 && r.message.length < 300);
});

test("non-Error values don't throw the handler", () => {
  for (const v of [null, undefined, 42, "boom", {}, { message: "quota exceeded" }]) {
    const r = describeAiError(v);
    assert.ok(r.message, `handled ${JSON.stringify(v)}`);
  }
  assert.equal(describeAiError({ message: "quota exceeded" }).kind, "quota", "plain objects are read too");
});
