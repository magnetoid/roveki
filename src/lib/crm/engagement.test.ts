import { test } from "node:test";
import assert from "node:assert/strict";
import { engagementBand, hasEngagementSignal, ENGAGEMENT_LABELS } from "./engagement";

const now = new Date("2026-06-29T00:00:00Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

test("unsubscribed always wins", () => {
  assert.equal(
    engagementBand({ status: "unsubscribed", omnisendUpdatedAt: now, lastTrackingAt: now, now }),
    "unsubscribed",
  );
});

test("recent email activity AND recent site activity is highly engaging", () => {
  assert.equal(
    engagementBand({ status: "subscribed", omnisendUpdatedAt: daysAgo(5), lastTrackingAt: daysAgo(3), now }),
    "highly",
  );
});

test("subscribed but quiet on both channels is not engaging", () => {
  assert.equal(
    engagementBand({ status: "subscribed", omnisendUpdatedAt: daysAgo(200), lastTrackingAt: daysAgo(120), now }),
    "not_engaging",
  );
});

test("one fresh signal is moderately engaging", () => {
  assert.equal(
    engagementBand({ status: "subscribed", omnisendUpdatedAt: daysAgo(5), lastTrackingAt: null, now }),
    "moderately",
  );
});

test("channel exclusivity overrides when email isn't the channel", () => {
  // Not email-subscribed, but engaged over SMS only.
  assert.equal(
    engagementBand({ status: "nonSubscribed", omnisendUpdatedAt: null, lastTrackingAt: null, hasSmsEngagement: true, now }),
    "sms_only",
  );
  assert.equal(
    engagementBand({ status: "nonSubscribed", omnisendUpdatedAt: null, lastTrackingAt: null, hasWhatsappEngagement: true, now }),
    "whatsapp_only",
  );
});

test("unsubscribed beats sms_only — an explicit opt-out is never downgraded", () => {
  assert.equal(
    engagementBand({
      status: "unsubscribed",
      omnisendUpdatedAt: null,
      lastTrackingAt: null,
      hasSmsEngagement: true,
      hasWhatsappEngagement: true,
      now,
    }),
    "unsubscribed",
  );
});

test("null everything (never synced) is not engaging, not a crash", () => {
  assert.equal(
    engagementBand({ status: null, omnisendUpdatedAt: null, lastTrackingAt: null, now }),
    "not_engaging",
  );
});

test("hasEngagementSignal is false only when we know nothing about the account", () => {
  assert.equal(hasEngagementSignal({ status: null, omnisendUpdatedAt: null, lastTrackingAt: null }), false);
  assert.equal(hasEngagementSignal({ status: "nonSubscribed", omnisendUpdatedAt: null, lastTrackingAt: null }), true);
  assert.equal(hasEngagementSignal({ status: null, omnisendUpdatedAt: daysAgo(400), lastTrackingAt: null }), true);
  assert.equal(hasEngagementSignal({ status: null, omnisendUpdatedAt: null, lastTrackingAt: daysAgo(400) }), true);
  assert.equal(
    hasEngagementSignal({ status: null, omnisendUpdatedAt: null, lastTrackingAt: null, hasSmsEngagement: true }),
    true,
  );
});

test("every band has a label", () => {
  for (const b of ["highly", "moderately", "not_engaging", "unsubscribed", "sms_only", "whatsapp_only"] as const)
    assert.ok(ENGAGEMENT_LABELS[b]);
});
