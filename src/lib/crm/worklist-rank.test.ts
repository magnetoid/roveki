import { test } from "node:test";
import assert from "node:assert/strict";
import {
  rankWork, totalAtStake, openCount, worklistHeadline, worklistSupport, type WorkRow,
} from "@/lib/crm/worklist-rank";

const money = (p: number) => `£${(p / 100).toLocaleString("en-GB", { maximumFractionDigits: 0 })}`;
const row = (o: Partial<WorkRow> & { key: string }): WorkRow => ({
  kind: "task", title: o.key, valuePence: null, overdueDays: 0, ...o,
});

test("money decides the order, not urgency", () => {
  const out = rankWork([
    row({ key: "cheap-but-ancient", valuePence: 41_200, overdueDays: 40 }),
    row({ key: "rich-and-fresh", valuePence: 420_000, overdueDays: 0 }),
  ]);
  assert.deepEqual(out.map((r) => r.key), ["rich-and-fresh", "cheap-but-ancient"]);
});

test("a valued row always outranks a valueless one, however long it has waited", () => {
  const out = rankWork([
    row({ key: "unknown-lead", valuePence: null, overdueDays: 30 }),
    row({ key: "small-deal", valuePence: 100, overdueDays: 0 }),
  ]);
  assert.deepEqual(out.map((r) => r.key), ["small-deal", "unknown-lead"]);
});

test("among valueless rows the longest wait goes first", () => {
  const out = rankWork([
    row({ key: "b", overdueDays: 1 }),
    row({ key: "a", overdueDays: 9 }),
  ]);
  assert.deepEqual(out.map((r) => r.key), ["a", "b"]);
});

test("equal rows keep a stable, defined order", () => {
  const a = rankWork([row({ key: "b" }), row({ key: "a" })]).map((r) => r.key);
  const b = rankWork([row({ key: "a" }), row({ key: "b" })]).map((r) => r.key);
  assert.deepEqual(a, b);
});

test("done work sinks below open work regardless of value", () => {
  const out = rankWork([
    row({ key: "done-big", valuePence: 999_999, done: true }),
    row({ key: "open-small", valuePence: 1 }),
  ]);
  assert.deepEqual(out.map((r) => r.key), ["open-small", "done-big"]);
});

test("the total counts only what is still at stake", () => {
  const rows = [
    row({ key: "a", valuePence: 100_000 }),
    row({ key: "b", valuePence: 20_000, done: true }),
    row({ key: "c", valuePence: null }),
  ];
  assert.equal(totalAtStake(rows), 100_000);
  assert.equal(openCount(rows), 2);
});

test("the headline names the count and the money", () => {
  const rows = [row({ key: "a", valuePence: 420_000 }), row({ key: "b", valuePence: 514_000 })];
  assert.equal(worklistHeadline(rows, money), "2 things worth doing today · £9,340 at stake");
});

test("one thing reads as one thing", () => {
  assert.equal(worklistHeadline([row({ key: "a", valuePence: 100 })], money), "1 thing worth doing today · £1 at stake");
});

test("a list with no money on it drops the money clause rather than claiming zero", () => {
  const out = worklistHeadline([row({ key: "a" }), row({ key: "b" })], money);
  assert.equal(out, "2 things worth doing today");
  assert.ok(!out.includes("£0"));
});

test("an empty list says so instead of counting to zero", () => {
  assert.equal(worklistHeadline([], money), "Nothing left on your list today");
  assert.equal(worklistSupport([], money), "Nothing is waiting on you.");
});

test("a fully cleared list reports the clearing and the snooze rule", () => {
  const rows = [row({ key: "a", done: true }), row({ key: "b", done: true })];
  assert.equal(worklistSupport(rows, money), "All 2 cleared. Anything snoozed comes back tomorrow morning.");
});

test("support names only the kinds actually present", () => {
  const out = worklistSupport([row({ key: "a", kind: "reply" }), row({ key: "b", kind: "reorder" })], money);
  assert.ok(out.includes("reorders and replies"), out);
  assert.ok(!out.includes("deals"), out);
});

test("support states what the top three are worth", () => {
  const rows = [
    row({ key: "a", kind: "deal", valuePence: 420_000 }),
    row({ key: "b", kind: "deal", valuePence: 100_000 }),
    row({ key: "c", kind: "deal", valuePence: 50_000 }),
    row({ key: "d", kind: "deal", valuePence: 10_000 }),
  ];
  assert.ok(worklistSupport(rows, money).includes("The top three carry £5,700 of it."));
});

test("rankWork does not mutate its input", () => {
  const rows = [row({ key: "b", valuePence: 1 }), row({ key: "a", valuePence: 2 })];
  rankWork(rows);
  assert.deepEqual(rows.map((r) => r.key), ["b", "a"]);
});
