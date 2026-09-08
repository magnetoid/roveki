import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { planPoll, newUids, advanceThroughSuccesses } from "./imap-watermark";

describe("imap poll watermark", () => {
  it("plans a bounded catch-up when there's no watermark yet", () => {
    assert.deepEqual(planPoll(null, "123"), { mode: "catchup" });
  });

  it("plans a catch-up when UIDVALIDITY changed (mailbox re-indexed)", () => {
    assert.deepEqual(planPoll({ lastUid: 500, uidValidity: "old" }, "new"), { mode: "catchup" });
  });

  it("plans a watermark run when the generation matches", () => {
    assert.deepEqual(planPoll({ lastUid: 500, uidValidity: "123" }, "123"), { mode: "watermark", fromUid: 500 });
  });

  it("newUids drops the `n:*` echo — IMAP returns the LAST message even above the range", () => {
    // Quiet mailbox: search for 501:* still returns uid 500. Without the filter
    // the newest message would be re-fetched on every poll forever.
    assert.deepEqual(newUids([500], 500), []);
    assert.deepEqual(newUids([500, 501, 503, 502], 500), [501, 502, 503]);
  });

  it("advance stops at the first failure so it retries next poll", () => {
    const next = advanceThroughSuccesses(500, [
      { uid: 501, ok: true },
      { uid: 502, ok: false },
      { uid: 503, ok: true },
    ]);
    // 503 succeeded but must NOT be skipped past — the watermark never looks
    // back, so advancing beyond 502 would lose that message forever.
    assert.equal(next, 501);
  });

  it("advance covers the whole batch when everything succeeds", () => {
    assert.equal(advanceThroughSuccesses(500, [{ uid: 502, ok: true }, { uid: 501, ok: true }]), 502);
  });

  it("no results keeps the base watermark", () => {
    assert.equal(advanceThroughSuccesses(500, []), 500);
  });

  it("read-state is irrelevant by construction: the plan is UID-driven", () => {
    // The regression this module exists for: mail read in Gmail before the next
    // tick used to be invisible to the `{ seen: false }` search. A watermark
    // plan never consults flags, so there is nothing seen-state can hide.
    const plan = planPoll({ lastUid: 100, uidValidity: "v" }, "v");
    assert.equal(plan.mode, "watermark");
  });
});
