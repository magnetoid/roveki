import { test } from "node:test";
import assert from "node:assert/strict";
import { semverGte, parseSemver } from "./semver";

test("parseSemver reads MAJOR.MINOR.PATCH, missing parts as 0", () => {
  assert.deepEqual(parseSemver("1.8.0"), [1, 8, 0]);
  assert.deepEqual(parseSemver("1.8"), [1, 8, 0]);
  assert.deepEqual(parseSemver("2"), [2, 0, 0]);
  assert.deepEqual(parseSemver(""), [0, 0, 0]);
  assert.deepEqual(parseSemver(null), [0, 0, 0]);
  assert.deepEqual(parseSemver("1.8.0-beta.1"), [1, 8, 0], "pre-release suffix ignored");
});

test("semverGte: equal versions are >=", () => {
  assert.equal(semverGte("1.8.0", "1.8.0"), true);
});

test("semverGte: newer patch/minor/major is >=", () => {
  assert.equal(semverGte("1.8.1", "1.8.0"), true);
  assert.equal(semverGte("1.9.0", "1.8.0"), true);
  assert.equal(semverGte("2.0.0", "1.9.9"), true);
});

test("semverGte: older is not >=", () => {
  assert.equal(semverGte("1.7.1", "1.8.0"), false);
  assert.equal(semverGte("1.8.0", "1.8.1"), false);
  assert.equal(semverGte("0.9.9", "1.0.0"), false);
});

test("semverGte compares numerically, not lexically (1.10.0 >= 1.9.0)", () => {
  assert.equal(semverGte("1.10.0", "1.9.0"), true);
  assert.equal(semverGte("1.9.0", "1.10.0"), false);
});

test("semverGte: missing/garbage version reads as 0.0.0 (never accidentally capable)", () => {
  assert.equal(semverGte(null, "1.8.0"), false);
  assert.equal(semverGte(undefined, "1.8.0"), false);
  assert.equal(semverGte("", "1.8.0"), false);
  assert.equal(semverGte("1.8.0", null), true);
});
