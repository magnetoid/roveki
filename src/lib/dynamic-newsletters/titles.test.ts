import { test } from "node:test";
import assert from "node:assert/strict";
import { normaliseTitle } from "./titles";

/** A book bought in one format counts as owned in every format, so formats
 * listed as separate products must normalise to the same title. */

test("formats of one title normalise to the same string", () => {
  assert.equal(normaliseTitle("Hitler's War (Hardback)"), "hitlers war");
  assert.equal(normaliseTitle("HITLERS WAR – Paperback"), "hitlers war");
  assert.equal(normaliseTitle("Café Society [eBook]"), "cafe society");
  assert.equal(normaliseTitle("The Road - Audiobook"), "the road");
});

test("& and 'and' match; inner format words are kept", () => {
  assert.equal(normaliseTitle("War & Peace"), normaliseTitle("War and Peace"));
  assert.equal(normaliseTitle("Paperback Writer"), "paperback writer");
});

test("blank stays blank", () => assert.equal(normaliseTitle("  "), ""));
