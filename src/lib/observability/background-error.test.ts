import { test } from "node:test";
import assert from "node:assert/strict";
import { backgroundOp } from "./background-error";

test("backgroundOp returns the value when the op succeeds", async () => {
  const result = await backgroundOp("ok", async () => 42);
  assert.equal(result, 42);
});

test("backgroundOp swallows the error, returns undefined, and logs (never silent)", async () => {
  const orig = console.error;
  const calls: unknown[][] = [];
  console.error = (...args: unknown[]) => { calls.push(args); };
  try {
    const result = await backgroundOp("delete widget", async () => {
      throw new Error("boom");
    });
    assert.equal(result, undefined);
    assert.equal(calls.length, 1, "must log exactly once");
    assert.match(String(calls[0][0]), /\[background\] delete widget failed:/);
  } finally {
    console.error = orig;
  }
});
