import { test } from "node:test";
import assert from "node:assert/strict";
import { movePick, REASON_LABEL } from "./rail";

/** The books block's settings rail: reordering picks, and the words "Check a
 * reader" uses for why each book was chosen. */

test("movePick moves within bounds and leaves the input alone", () => {
  const list = ["a", "b", "c"];
  assert.deepEqual(movePick(list, 2, -1), ["a", "c", "b"]);
  assert.deepEqual(movePick(list, 0, -1), ["a", "b", "c"]);
  assert.deepEqual(movePick(list, 2, 1), ["a", "b", "c"]);
  assert.deepEqual(list, ["a", "b", "c"]);
});

test("every slot reason has a label", () => {
  assert.deepEqual(Object.keys(REASON_LABEL).sort(), ["best-seller", "owned-best-seller", "owned-pick", "pick"]);
  assert.equal(REASON_LABEL.pick, "Your pick");
});
