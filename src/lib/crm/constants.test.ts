import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SUGGESTED_TAGS,
  DOCUMENT_TYPES,
  DOCUMENT_TYPE_VALUES,
  documentTypeLabel,
  ACCOUNT_STATUSES,
  ACCOUNT_STATUS_VALUES,
  COMPLAINT_CATEGORIES,
  COMPLAINT_CATEGORY_VALUES,
  COMPLAINT_SEVERITIES,
  COMPLAINT_SEVERITY_VALUES,
  COMPLAINT_STATUSES,
  COMPLAINT_STATUS_VALUES,
  complaintCategoryLabel,
  complaintSeverityLabel,
} from "./constants";

test("SUGGESTED_TAGS includes the two new locality tags (§13)", () => {
  assert.ok((SUGGESTED_TAGS as readonly string[]).includes("Local to Nottingham"));
  assert.ok((SUGGESTED_TAGS as readonly string[]).includes("London clinic"));
});

test("DOCUMENT_TYPES covers every §18 value", () => {
  const expected = [
    "certificate", "training_eligibility", "prescriber", "clinic",
    "distributor_agreement", "nda", "business_plan", "registration",
    "pricing_agreement", "quote", "other",
  ];
  assert.deepEqual([...DOCUMENT_TYPE_VALUES].sort(), [...expected].sort());
  assert.equal(DOCUMENT_TYPES.length, expected.length);
});

test("documentTypeLabel maps known values and falls back to the raw value", () => {
  assert.equal(documentTypeLabel("training_eligibility"), "Training eligibility");
  assert.equal(documentTypeLabel("nope"), "nope");
});

test("ACCOUNT_STATUSES are the §3 manual override values (no 'Auto')", () => {
  assert.deepEqual(
    [...ACCOUNT_STATUS_VALUES],
    ["New", "Active", "VIP", "Reactivated", "At-Risk", "Churned"],
  );
  assert.equal(ACCOUNT_STATUSES, ACCOUNT_STATUS_VALUES);
});

test("COMPLAINT_CATEGORIES covers all 8 complaint types (§15)", () => {
  const expected = [
    "refund", "damaged_parcel", "missing_item", "late_delivery",
    "product_issue", "chargeback", "support_ticket", "other",
  ];
  assert.deepEqual([...COMPLAINT_CATEGORY_VALUES].sort(), [...expected].sort());
  assert.equal(COMPLAINT_CATEGORIES.length, expected.length);
});

test("complaintCategoryLabel maps known values and falls back to the raw value", () => {
  assert.equal(complaintCategoryLabel("damaged_parcel"), "Damaged parcel");
  assert.equal(complaintCategoryLabel("product_issue"), "Product issue");
  assert.equal(complaintCategoryLabel("unknown"), "unknown");
});

test("COMPLAINT_SEVERITIES covers all 3 severity levels (§15)", () => {
  const expected = ["low", "medium", "high"];
  assert.deepEqual([...COMPLAINT_SEVERITY_VALUES].sort(), [...expected].sort());
  assert.equal(COMPLAINT_SEVERITIES.length, expected.length);
});

test("complaintSeverityLabel maps known values and falls back to the raw value", () => {
  assert.equal(complaintSeverityLabel("low"), "Low");
  assert.equal(complaintSeverityLabel("high"), "High");
  assert.equal(complaintSeverityLabel("unknown"), "unknown");
});

test("COMPLAINT_STATUS_VALUES covers all 3 status values (§15)", () => {
  const expected = ["open", "resolved", "dismissed"];
  assert.deepEqual([...COMPLAINT_STATUS_VALUES].sort(), [...expected].sort());
  assert.equal(COMPLAINT_STATUSES.length, expected.length);
});
