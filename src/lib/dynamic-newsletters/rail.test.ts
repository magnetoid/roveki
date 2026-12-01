import { test } from "node:test";
import assert from "node:assert/strict";
import { missingLinkNote, movePick, REASON_LABEL } from "./rail";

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

test("the rail warns when picks have no shop link, and says nothing when all do", () => {
  const linked = { permalink: "https://shop.example.com/products/a" };
  const unlinked = { permalink: null };
  assert.equal(missingLinkNote([linked, linked]), null);
  assert.equal(
    missingLinkNote([linked, unlinked]),
    "1 of these books has no link to your shop yet, so its button would go nowhere. Set the shop link in Super Admin → Plugins → Dynamic newsletters.",
  );
  assert.equal(
    missingLinkNote([unlinked, unlinked]),
    "2 of these books have no link to your shop yet, so their buttons would go nowhere. Set the shop link in Super Admin → Plugins → Dynamic newsletters.",
  );
});
