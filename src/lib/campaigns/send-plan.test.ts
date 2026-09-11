import { test } from "node:test";
import assert from "node:assert/strict";
import {
  recipientsValue,
  attributionValue,
  sendPlanCaption,
  unsubscribeNote,
  type SendPlanFigures,
} from "./send-plan";

/**
 * The wizard's Send plan narrates four counts. These tests pin the two things
 * that make the narration honest rather than flattering: an unknown figure is
 * never rendered as a zero, and the suppression sentence always carries the
 * "as of the last sync" qualifier (the count comes from the Omnisend mirror, not
 * from Omnisend).
 */
const base: SendPlanFigures = {
  channelLabel: "Email",
  audiencePicked: true,
  resend: false,
  total: 480,
  reachable: 312,
  suppressed: 9,
  attributionWindowDays: 5,
};

test("recipients pairs the reachable count with the suppressed clause", () => {
  assert.equal(recipientsValue(base), "312 · 9 suppressed");
});

test("a zero suppression count gets no clause", () => {
  assert.equal(recipientsValue({ ...base, suppressed: 0 }), "312");
  assert.equal(recipientsValue({ ...base, suppressed: null }), "312");
});

test("an audience in flight says so instead of showing a stale number", () => {
  assert.equal(recipientsValue({ ...base, reachable: null }), "Estimating…");
  assert.equal(recipientsValue({ ...base, audiencePicked: false, reachable: null, total: null }), "—");
});

test("thousands are separated without a locale", () => {
  assert.equal(recipientsValue({ ...base, reachable: 12450, suppressed: 0 }), "12,450");
});

test("the caption states the reach, the suppression and the attribution window", () => {
  const c = sendPlanCaption(base);
  assert.equal(
    c,
    "312 of 480 in this segment can be reached on Email. 9 of those are opted out or unsubscribed as of the last Omnisend sync and are skipped at send. Orders within 5 days of a click count toward this campaign.",
  );
});

test("nobody suppressed still explains that consent is re-checked at send", () => {
  assert.match(sendPlanCaption({ ...base, suppressed: 0 }), /consent is checked again for each one at send/);
});

test("a resend describes non-openers, not a segment", () => {
  const c = sendPlanCaption({ ...base, resend: true, total: 900, reachable: 214 });
  assert.match(c, /214 of the 900 people the original campaign was sent to never opened it/);
  assert.doesNotMatch(c, /segment/);
});

test("with no audience the caption asks for one and still explains attribution", () => {
  const c = sendPlanCaption({ ...base, audiencePicked: false, total: null, reachable: null, suppressed: null });
  assert.equal(c, "Pick an audience to see who this reaches. Orders within 5 days of a click count toward this campaign.");
});

test("a one-day attribution window is singular", () => {
  assert.equal(attributionValue(1), "1 day");
  assert.equal(attributionValue(5), "5 days");
  assert.match(sendPlanCaption({ ...base, attributionWindowDays: 1 }), /within 1 day of a click/);
});

test("the footer note warns only when there is no public URL", () => {
  assert.equal(unsubscribeNote(true).warn, false);
  const off = unsubscribeNote(false);
  assert.equal(off.warn, true);
  assert.match(off.text, /Settings → Branding/);
});
