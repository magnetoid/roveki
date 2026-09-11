import test from "node:test";
import assert from "node:assert/strict";
import { MIN_PASSWORD, passwordProblem, resetStageCopy } from "./reset-copy";

test("a dead link says why it is dead and where to get a live one", () => {
  const c = resetStageCopy("no-token");
  assert.equal(c.title, "This link won't work");
  assert.match(c.description, /expire after 1 hour|expires after 1 hour|expire/);
  assert.match(c.description, /sign-in screen/);
});

test("the form states the rule it is about to enforce", () => {
  const c = resetStageCopy("form");
  assert.equal(c.title, "Choose a new password");
  assert.equal(c.description, "At least 8 characters. Setting it signs you in on this device.");
});

test("the done state is terminal, not an instruction", () => {
  assert.deepEqual(resetStageCopy("done"), { title: "Password updated", description: "Taking you in…" });
});

test("length is checked before the match, so the more basic fault is reported first", () => {
  assert.equal(passwordProblem("short", "different"), "Password must be at least 8 characters.");
  assert.equal(passwordProblem("longenough", "longenoug"), "Passwords don't match.");
  assert.equal(passwordProblem("longenough", "longenough"), null);
});

test("the boundary is inclusive — exactly the minimum passes", () => {
  const exact = "a".repeat(MIN_PASSWORD);
  assert.equal(passwordProblem(exact, exact), null);
  const oneShort = "a".repeat(MIN_PASSWORD - 1);
  assert.equal(passwordProblem(oneShort, oneShort), "Password must be at least 8 characters.");
});
