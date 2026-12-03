import { test } from "node:test";
import assert from "node:assert/strict";
import { segmentsEmptyDescription } from "./empty-state";

test("with the store on, the empty Segments page offers the prebuilt templates and AI", () => {
  const text = segmentsEmptyDescription(true);
  assert.match(text, /prebuilt RFM, lifecycle/);
  assert.match(text, /generate one with AI/);
});

test("with the store off, the empty Segments page offers only what the page has", () => {
  const text = segmentsEmptyDescription(false);
  for (const gone of [/RFM/, /lifecycle/, /replenishment/, /per-product/, /AI/, /templates?/i]) {
    assert.doesNotMatch(text, gone);
  }
  assert.match(text, /New segment/);
  assert.match(text, /New list/);
});
