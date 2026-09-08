import { test } from "node:test";
import assert from "node:assert/strict";
import { fingerprintError, normalizeErrorMessage, topStackFrame } from "./error-fingerprint";

test("normalize folds volatile values: numbers, uuids, hex ids, emails", () => {
  assert.equal(
    normalizeErrorMessage("order 12345 not found for a1b2c3d4-e5f6-7890-abcd-ef1234567890"),
    "order <n> not found for <uuid>",
  );
  assert.equal(normalizeErrorMessage("lookup failed for jane@example.com"), "lookup failed for <email>");
  assert.equal(normalizeErrorMessage("bad token deadbeefdeadbeef"), "bad token <hex>");
});

test("same defect with different ids fingerprints identically", () => {
  const a = fingerprintError({ source: "console", message: "[api/orders] failed: order 101 not found" });
  const b = fingerprintError({ source: "console", message: "[api/orders] failed: order 999 not found" });
  assert.equal(a, b);
});

test("different source or message stays apart", () => {
  const base = { message: "boom", stack: null };
  assert.notEqual(fingerprintError({ source: "client", ...base }), fingerprintError({ source: "server", ...base }));
  assert.notEqual(
    fingerprintError({ source: "server", message: "boom" }),
    fingerprintError({ source: "server", message: "bang" }),
  );
});

test("top frame strips line:col so rebuilds don't split groups", () => {
  const v1 = "Error: x\n    at handler (/var/task/.next/server/app/api/route.js:12:34)";
  const v2 = "Error: x\n    at handler (/var/task/.next/server/app/api/route.js:99:1)";
  assert.equal(topStackFrame(v1), topStackFrame(v2));
  assert.equal(fingerprintError({ source: "server", message: "x", stack: v1 }), fingerprintError({ source: "server", message: "x", stack: v2 }));
});

test("stackless report still fingerprints", () => {
  assert.equal(topStackFrame(null), "");
  assert.ok(fingerprintError({ source: "client", message: "ResizeObserver loop" }).length === 20);
});
