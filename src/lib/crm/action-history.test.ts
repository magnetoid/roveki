import { test } from "node:test";
import assert from "node:assert/strict";
import { buildActionHistory } from "./action-history";
import type { ComplaintView } from "./complaints";

const empty = {
  orders: [],
  notes: [],
  tasks: [],
  messages: [],
  deals: [],
  webEvents: [],
  pushSends: [],
  currency: "GBP",
};

test("emits a complaint event from a ComplaintView", () => {
  const complaint: ComplaintView = {
    id: 7,
    customerKey: "a@b.com",
    orderId: 1234,
    category: "damaged_parcel",
    severity: "high",
    body: "Box arrived crushed",
    status: "open",
    createdBy: 1,
    createdAt: new Date("2026-06-01T10:00:00.000Z"),
    createdByName: "Jo",
  };
  const ev = buildActionHistory({ ...empty, complaints: [complaint] });
  const hit = ev.find((e) => e.id === "complaint-7");
  assert.ok(hit, "expected a complaint-7 event");
  assert.equal(hit!.kind, "complaint");
  assert.match(hit!.title, /Damaged parcel/);
  assert.equal(hit!.actor, "Jo");
});

test("complaints field is optional", () => {
  const ev = buildActionHistory(empty);
  assert.equal(ev.length, 0);
});
