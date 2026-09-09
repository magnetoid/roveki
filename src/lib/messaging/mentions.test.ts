import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveMentions } from "./mentions";

const USERS = [
  { id: 1, name: "Marko Tiosavljevic", email: "marko@example.com", active: true },
  { id: 2, name: "Jane Dawson", email: "jane@example.com", active: true },
  { id: 3, name: "Jane Smith", email: "jsmith@example.com", active: true },
  { id: 4, name: null, email: "ops@example.com", active: true },
  { id: 5, name: "Old Timer", email: "old@example.com", active: false },
];

describe("resolveMentions", () => {
  it("matches a unique first name", () => {
    assert.deepEqual(resolveMentions("ping @Marko about this", USERS), [1]);
  });

  it("matches a full name (two words after @)", () => {
    assert.deepEqual(resolveMentions("cc @Jane Dawson please", USERS), [2]);
  });

  it("skips an ambiguous first name instead of guessing", () => {
    assert.deepEqual(resolveMentions("ask @Jane about it", USERS), []);
  });

  it("matches the email local part when there is no name", () => {
    assert.deepEqual(resolveMentions("escalate to @ops now", USERS), [4]);
  });

  it("is case-insensitive and dedupes repeats", () => {
    assert.deepEqual(resolveMentions("@marko and again @MARKO", USERS), [1]);
  });

  it("ignores inactive users and plain emails without @mention intent", () => {
    assert.deepEqual(resolveMentions("@Old Timer should not fire", USERS), []);
    assert.deepEqual(resolveMentions("no mentions here at all", USERS), []);
  });

  it("falls back to the first word when the second word is not part of the name", () => {
    assert.deepEqual(resolveMentions("thanks @Marko really", USERS), [1]);
  });
});
