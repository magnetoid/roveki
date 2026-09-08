import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { enterRequestContext, currentRequestId, currentContext, runWithRequestContext } from "./context";

/**
 * WHERE you call enterRequestContext decides whether anyone else ever sees it.
 *
 * `AsyncLocalStorage.enterWith()` binds the store to the currently-executing
 * async resource. An async function's body runs synchronously in its CALLER's
 * resource up to the first `await`; after that it has its own. So entering
 * before the first await reaches the caller, and entering after it does not.
 *
 * This was not academic. `getCurrentUser` awaited `cookies()`, then awaited
 * `headers()`, and only then entered the context — so nothing above it ever saw
 * one. Every 500 response body went out with no `requestId`, and every Super
 * Admin error-log row had null requestId and null user attribution, making a
 * reported error impossible to tie to anything in the logs. It was invisible
 * because the context still existed *inside* getCurrentUser; it simply never
 * escaped.
 *
 * These tests pin the mechanism, so a future refactor that moves the call after
 * an await fails here instead of silently blinding the error log again.
 */

test("entering BEFORE the first await reaches the caller", async () => {
  async function callee() {
    enterRequestContext({ requestId: "before-await" });
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 1));
  }
  await callee();
  assert.equal(currentRequestId(), "before-await", "the caller can see the context the callee opened");
});

test("entering AFTER an await does NOT reach the caller — the original bug", async () => {
  // Kept as a test rather than a comment: this is the exact shape that shipped,
  // and it must stay demonstrably broken so nobody 'simplifies' the fix back
  // into it.
  async function callee() {
    await Promise.resolve();
    enterRequestContext({ requestId: "after-await" });
    // Inside the callee it looks fine — which is why this went unnoticed.
    assert.equal(currentRequestId(), "after-await");
  }
  await callee();
  assert.notEqual(currentRequestId(), "after-await", "the caller sees nothing");
});

test("the returned context is LIVE — mutating it updates what readers see", async () => {
  // The fix depends on this: the proxy-stamped id cannot be read synchronously
  // (headers() is async in Next 16), so we mint an id now and overwrite it when
  // headers resolve. That only works if the object in the store is the same one.
  async function callee() {
    const ctx = enterRequestContext({ requestId: "minted" });
    await Promise.resolve();
    ctx.requestId = "stamped-by-proxy";
    ctx.userId = 42;
  }
  await callee();
  assert.equal(currentRequestId(), "stamped-by-proxy");
  assert.equal(currentContext()?.userId, 42);
});

test("a second enter does not steal the id, and fills only blanks", async () => {
  await runWithRequestContext({ requestId: "first" }, async () => {
    const again = enterRequestContext({ requestId: "second", userId: 7, path: "/x" });
    assert.equal(again.requestId, "first", "the first id wins for the whole request");
    assert.equal(again.userId, 7, "but a blank is filled in");
    assert.equal(currentRequestId(), "first");
  });
});

test("an established userId is not overwritten by a later enter", () => {
  runWithRequestContext({ requestId: "r", userId: 1 }, () => {
    enterRequestContext({ userId: 999 });
    assert.equal(currentContext()?.userId, 1, "the authenticated user is decided once");
  });
});

test("outside any request, reading the context is undefined, not a throw", () => {
  // Build steps and CLI scripts call into the same code paths.
  assert.doesNotThrow(() => currentContext());
});

test("getCurrentUser opens the context before its first await", () => {
  // The tests above pin the MECHANISM; this pins the one call site that has to
  // obey it. Without this, moving `beginRequestContext()` a couple of lines down
  // — below `await cookies()`, say — silently reinstates the original bug and
  // every test still passes, because the context is only broken as seen from
  // OUTSIDE the function.
  const src = readFileSync(new URL("../session.ts", import.meta.url), "utf8");
  const start = src.indexOf("export const getCurrentUser = cache(");
  assert.ok(start > 0, "found getCurrentUser");
  // Comments stripped first: the function's own doc mentions "await", and
  // matching that instead of real code made this pass for the wrong reason.
  const body = src
    .slice(start, src.indexOf("\n});", start))
    .replace(/\/\/[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");

  const enterAt = body.indexOf("beginRequestContext()");
  const awaitAt = body.indexOf("await ");
  assert.ok(enterAt > 0, "getCurrentUser still opens a request context");
  assert.ok(awaitAt > 0, "getCurrentUser still awaits something");
  assert.ok(
    enterAt < awaitAt,
    "beginRequestContext() must come BEFORE the first await, or the context never reaches the caller",
  );
});
