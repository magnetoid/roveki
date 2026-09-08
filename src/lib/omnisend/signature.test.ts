import { test } from "node:test";
import assert from "node:assert/strict";
import { memberSignature } from "./push";

/**
 * The push refresh-skip signature. A scheduled property push must re-POST a
 * member ONLY when their payload changed — otherwise every existing member is
 * refreshed every run (160ms each), blowing the daily cron budget. So the
 * signature must be stable for unchanged data and differ when the tag, name, or
 * any pushed property changes.
 */
const base = {
  customerKey: "a@x.com",
  email: "a@x.com",
  firstName: "Ann",
  lastName: "Lee",
  rfmSegment: "Champions",
  rfmScore: "555",
  lifecycleStage: "Active",
  frequencyBand: "High",
  ordersCount: 12,
  totalSpent: "1234.50",
  clv: "2000",
  recencyDays: 5,
  medianInterpurchaseDays: "30",
  predictedNextOrderAt: new Date("2026-08-01T00:00:00Z"),
  reorderStatus: "due_soon",
  cohortMonth: "2025-01",
};

test("identical member + tag produces the identical signature", () => {
  assert.equal(memberSignature(base, "seg:vip", true), memberSignature({ ...base }, "seg:vip", true));
});

test("a changed property changes the signature (member gets refreshed)", () => {
  const before = memberSignature(base, "seg:vip", true);
  assert.notEqual(before, memberSignature({ ...base, lifecycleStage: "Lapsed" }, "seg:vip", true));
  assert.notEqual(before, memberSignature({ ...base, totalSpent: "1300.00" }, "seg:vip", true));
});

test("a tag rename changes every signature (everyone re-tagged)", () => {
  assert.notEqual(memberSignature(base, "seg:vip", true), memberSignature(base, "seg:vip-2", true));
});

test("properties are ignored when not pushed (pushProperties off)", () => {
  // With includeProps=false only tag + name matter, so a property change is a no-op.
  assert.equal(
    memberSignature(base, "seg:vip", false),
    memberSignature({ ...base, lifecycleStage: "Lapsed" }, "seg:vip", false),
  );
});
