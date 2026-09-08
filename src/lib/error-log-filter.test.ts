import { test } from "node:test";
import assert from "node:assert/strict";
import { argsToReport } from "./observability/error-log";

/**
 * The console-capture filter: real app failures are logged, but framework/runtime
 * NOTICES (React dev warnings, Node process warnings) are dropped — one Node
 * ExperimentalWarning was folding thousands of times and drowning the error log.
 */
test("drops Node process warnings", () => {
  assert.equal(
    argsToReport(["(node:12345) ExperimentalWarning: vm.USE_MAIN_CONTEXT_DEFAULT_LOADER is an experimental feature"]),
    null,
  );
  assert.equal(argsToReport(["(node:987) [DEP0040] DeprecationWarning: The punycode module is deprecated"]), null);
});

test("still drops React dev warnings", () => {
  assert.equal(argsToReport(["Warning: Each child in a list should have a unique key prop."]), null);
});

test("keeps a real application error", () => {
  const r = argsToReport(["[woo] sync failed:", new Error("connect ETIMEDOUT")]);
  assert.ok(r);
  assert.equal(r!.source, "console");
  assert.match(r!.message, /sync failed.*ETIMEDOUT/);
});

test("routes a [cron ...] failure to the cron source", () => {
  const r = argsToReport(["[cron] digest failed:", new Error("boom")]);
  assert.equal(r?.source, "cron");
});
