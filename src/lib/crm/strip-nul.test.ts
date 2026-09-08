import { test } from "node:test";
import assert from "node:assert/strict";
import { stripNul } from "@/lib/messaging/inbound";

/**
 * NUL stripping for inbound text. Postgres `text` rejects U+0000, so a message
 * carrying one used to throw on INSERT and pin the UID-watermark poller. This
 * removes it while leaving every other character (incl. other control chars,
 * which Postgres accepts) intact.
 */
const NUL = "\u0000";

test("removes embedded NUL bytes anywhere in the string", () => {
  assert.equal(stripNul(`a${NUL}b${NUL}c`), "abc");
  assert.equal(stripNul(`${NUL}leading`), "leading");
  assert.equal(stripNul(`trailing${NUL}`), "trailing");
  assert.equal(stripNul(NUL + NUL), "");
});

test("leaves clean strings and other control chars untouched", () => {
  assert.equal(stripNul("hello world"), "hello world");
  // Tabs/newlines are valid in Postgres text — only U+0000 is the problem.
  assert.equal(stripNul("line1\n\tline2"), "line1\n\tline2");
  assert.equal(stripNul(""), "");
});

test("passes null/undefined through unchanged", () => {
  assert.equal(stripNul(null), null);
  assert.equal(stripNul(undefined), undefined);
});
