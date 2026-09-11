import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sendReadiness,
  PRODUCT_SNAPSHOT_CAPTION,
  BRAND_ACCENT_CAPTION,
  NOTHING_SELECTED_CAPTION,
} from "./designer-copy";

/** The designer's narration. These assertions are about HONESTY, not wording:
 * each one pins a claim the code has to be able to keep. */

test("an unsaved email is not send-ready, and the note says what to do", () => {
  const r = sendReadiness(false);
  assert.equal(r.tone, "risk");
  assert.equal(r.lead, "Not send-ready:");
  assert.match(r.sentence, /Save/);
  assert.match(r.sentence, /Content step/);
});

test("a saved body is send-ready and names the wizard gate it mirrors", () => {
  const r = sendReadiness(true);
  assert.equal(r.tone, "ok");
  assert.equal(r.lead, "Send-ready:");
  assert.match(r.sentence, /Content step is green/);
});

test("the ready note attributes the unsubscribe link to send time, not the footer", () => {
  // decorateEmailHtml() appends it when the body has none; no block owns it and
  // there is no {unsubscribe_url} token, so the copy must not imply either.
  const s = sendReadiness(true).sentence;
  assert.match(s, /at send time/);
  assert.doesNotMatch(s, /\{unsubscribe/);
  assert.doesNotMatch(s, /footer block/i);
});

test("neither state promises a number the screen has not measured", () => {
  for (const saved of [true, false]) {
    assert.doesNotMatch(sendReadiness(saved).sentence, /\d/);
  }
});

test("the product caption says the snapshot does not follow the store", () => {
  assert.match(PRODUCT_SNAPSHOT_CAPTION, /do not update/);
});

test("the brand caption admits the accent only seeds new blocks", () => {
  assert.match(BRAND_ACCENT_CAPTION, /NEW blocks/);
  assert.match(BRAND_ACCENT_CAPTION, /keep the colour they were inserted with/);
});

test("the empty state tells you how to leave it", () => {
  assert.match(NOTHING_SELECTED_CAPTION, /click a block/i);
});
