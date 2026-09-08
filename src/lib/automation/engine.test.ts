import { test } from "node:test";
import assert from "node:assert/strict";
import { advanceEnrollment, shouldEnroll, rollToWorkingDay, buildCapChecker, type EngineDeps, type RecordActionInput } from "./engine";
import type { AutomationStep, AutomationTrigger } from "./types";
import { END_JUMP } from "./types";

test("shouldEnroll: the fast tick enrolls only event triggers", () => {
  const seg: AutomationTrigger = { type: "segment", segmentId: 1 };
  const evt: AutomationTrigger = { type: "event", event: "tag_added", tag: "Landing lead" };
  const man: AutomationTrigger = { type: "manual" };
  const ann: AutomationTrigger = { type: "date", date: "first_order_anniversary" };
  // events mode (the */5 tick)
  assert.equal(shouldEnroll(evt, "events"), true);
  assert.equal(shouldEnroll(seg, "events"), false, "segment scans stay off the fast tick");
  assert.equal(shouldEnroll(man, "events"), false);
  assert.equal(shouldEnroll(ann, "events"), false, "anniversary scans stay off the fast tick");
  // all mode (the daily tick)
  assert.equal(shouldEnroll(seg, "all"), true);
  assert.equal(shouldEnroll(evt, "all"), true);
  assert.equal(shouldEnroll(man, "all"), false, "manual never auto-enrolls");
  assert.equal(shouldEnroll(ann, "all"), true, "anniversaries enroll on the daily tick");
  // none
  assert.equal(shouldEnroll(evt, "none"), false);
});

/** A recording fake of the engine's IO boundary — lets us assert control flow. */
function makeDeps(over: Partial<EngineDeps> = {}) {
  const calls: { recorded: RecordActionInput[]; sends: number; tags: string[]; tasks: number; waiting?: { nextIndex: number; wakeAt: Date }; blocked?: { stepIndex: number; actionId: number }; completed: boolean } = {
    recorded: [],
    sends: 0,
    tags: [],
    tasks: 0,
    completed: false,
  };
  let nextActionId = 100;
  const inserted = new Set<number>(); // track which stepIndexes already have an action
  const deps: EngineDeps = {
    now: () => new Date("2026-06-28T12:00:00Z"),
    matchesCondition: async () => true,
    canContact: async () => ({ ok: true }),
    resolveRecipient: async () => "to@example.com",
    renderBody: async (_k, s) => ({ subject: s.subject ?? "S", body: s.body }),
    send: async () => {
      calls.sends++;
      return { ok: true, messageId: 999 };
    },
    addTag: async (_k, tag) => {
      calls.tags.push(tag);
    },
    createTask: async () => {
      calls.tasks++;
      return 555;
    },
    recordAction: async (_eid, _aid, _ck, input) => {
      calls.recorded.push(input);
      const isNew = !inserted.has(input.stepIndex);
      inserted.add(input.stepIndex);
      return { id: nextActionId++, inserted: isNew };
    },
    updateAction: async () => {},
    setWaiting: async (_eid, nextIndex, wakeAt) => {
      calls.waiting = { nextIndex, wakeAt };
    },
    blockOnApproval: async (_eid, stepIndex, actionId) => {
      calls.blocked = { stepIndex, actionId };
    },
    complete: async () => {
      calls.completed = true;
    },
    ...over,
  };
  return { deps, calls };
}

const enroll = (currentStepIndex = 0) => ({ id: 1, automationId: 7, customerKey: "c@x.com", currentStepIndex });

test("empty steps → completes immediately", async () => {
  const { deps, calls } = makeDeps();
  const out = await advanceEnrollment(enroll(), { id: 7, steps: [], autoSend: true }, deps);
  assert.equal(out.outcome, "empty");
  assert.equal(calls.completed, true);
});

test("wait step sets wakeAt and advances cursor past the wait", async () => {
  const steps: AutomationStep[] = [{ kind: "wait", unit: "days", amount: 3 }];
  const { deps, calls } = makeDeps();
  const out = await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(out.outcome, "waiting");
  assert.equal(calls.waiting?.nextIndex, 1);
  // 3 days after the fixed now
  assert.equal(calls.waiting?.wakeAt.toISOString(), "2026-07-01T12:00:00.000Z");
});

test("terminal wait parks at END_JUMP, not the steps.length sentinel", async () => {
  // A wait whose `next` is END_JUMP is the LAST step of its branch. It must park at
  // END_JUMP (→ completes next tick), never at steps.length: that positional sentinel is
  // shared by every terminal branch, so a later "add a step" append (which grows the
  // array) would turn that index into a real step and wrongly pull these finished
  // enrollments into a sibling branch's new step. Regression guard for that collision.
  const steps: AutomationStep[] = [{ kind: "wait", unit: "days", amount: 1, next: END_JUMP }];
  const { deps, calls } = makeDeps();
  const out = await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(out.outcome, "waiting");
  assert.equal(calls.waiting?.nextIndex, END_JUMP, "terminal wait must not park at steps.length");
});

test("wait rolls forward to a working day when wakeAt lands on a weekend", async () => {
  // 2026-06-26 is a Friday; +1 day = Saturday → must roll to a working day.
  // Working days now flow through the shapeSendTime seam — same assertion.
  const steps: AutomationStep[] = [{ kind: "wait", unit: "days", amount: 1 }];
  const { deps, calls } = makeDeps({
    now: () => new Date("2026-06-26T12:00:00Z"),
    shapeSendTime: (d, ctx) => (ctx === "wait" ? rollToWorkingDay(d, [1, 2, 3, 4, 5]) : d),
  });
  const out = await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(out.outcome, "waiting");
  const day = calls.waiting!.wakeAt.getDay();
  assert.ok([1, 2, 3, 4, 5].includes(day), `expected a working weekday, got day ${day}`);
});

test("wait untilTime lands the wake at the target wall-clock time", async () => {
  // Winter (GMT) date so London wall time is UTC: 12:00 + 1 day, then untilTime 10:00 lands the following day.
  const steps: AutomationStep[] = [{ kind: "wait", unit: "days", amount: 1, untilTime: "10:00" }];
  const { deps, calls } = makeDeps({ now: () => new Date("2026-01-14T12:00:00Z") });
  const out = await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(out.outcome, "waiting");
  assert.equal(calls.waiting!.wakeAt.toISOString(), "2026-01-16T10:00:00.000Z");
});

test("QUIET HOURS: a due auto-send defers PRE-CLAIM — no action row, parked on the same step", async () => {
  const steps: AutomationStep[] = [{ kind: "send_message", channel: "email", body: "hi" }];
  const windowEnd = new Date("2026-01-15T08:00:00Z");
  const { deps, calls } = makeDeps({
    now: () => new Date("2026-01-14T23:30:00Z"),
    shapeSendTime: (d, ctx) => (ctx === "send" ? windowEnd : d),
  });
  const out = await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(out.outcome, "waiting");
  assert.equal(calls.recorded.length, 0, "defer must happen before any claim — no action row");
  assert.equal(calls.sends, 0);
  assert.equal(calls.waiting!.nextIndex, 0, "parked ON the send step for a clean re-entry");
  assert.equal(calls.waiting!.wakeAt, windowEnd);
});

test("QUIET HOURS: outside the window the send fires normally", async () => {
  const steps: AutomationStep[] = [{ kind: "send_message", channel: "email", body: "hi" }];
  const { deps, calls } = makeDeps({ shapeSendTime: (d) => d });
  const out = await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(out.outcome, "completed");
  assert.equal(calls.sends, 1);
});

test("QUIET HOURS: approval drafts are never deferred (a draft isn't a send)", async () => {
  const steps: AutomationStep[] = [{ kind: "send_message", channel: "email", body: "hi" }];
  const { deps, calls } = makeDeps({
    now: () => new Date("2026-01-14T23:30:00Z"),
    shapeSendTime: () => new Date("2026-01-15T08:00:00Z"),
  });
  const out = await advanceEnrollment(enroll(), { id: 7, steps, autoSend: false }, deps);
  assert.equal(out.outcome, "blocked", "approval path must queue the draft, not defer");
  assert.equal(calls.recorded.length, 1);
});

test("condition true continues to next step", async () => {
  const steps: AutomationStep[] = [
    { kind: "condition", criteria: { match: "all", conditions: [] }, onFalse: "skip_to_end" },
    { kind: "add_tag", tag: "passed" },
  ];
  const { deps, calls } = makeDeps({ matchesCondition: async () => true });
  await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.deepEqual(calls.tags, ["passed"]);
  assert.equal(calls.completed, true);
});

test("condition false with skip_to_end completes without running later steps", async () => {
  const steps: AutomationStep[] = [
    { kind: "condition", criteria: { match: "all", conditions: [] }, onFalse: "skip_to_end" },
    { kind: "add_tag", tag: "should-not-run" },
  ];
  const { deps, calls } = makeDeps({ matchesCondition: async () => false });
  await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.deepEqual(calls.tags, []);
  assert.equal(calls.completed, true);
});

test("condition false with skip_next skips exactly one step", async () => {
  const steps: AutomationStep[] = [
    { kind: "condition", criteria: { match: "all", conditions: [] }, onFalse: "skip_next" },
    { kind: "add_tag", tag: "skipped" },
    { kind: "add_tag", tag: "runs" },
  ];
  const { deps, calls } = makeDeps({ matchesCondition: async () => false });
  await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.deepEqual(calls.tags, ["runs"]);
  assert.equal(calls.completed, true);
});

test("add_tag and create_task execute inline and record actions", async () => {
  const steps: AutomationStep[] = [
    { kind: "add_tag", tag: "vip" },
    { kind: "create_task", title: "Call them" },
  ];
  const { deps, calls } = makeDeps();
  await advanceEnrollment(enroll(), { id: 7, steps, autoSend: false }, deps);
  assert.deepEqual(calls.tags, ["vip"]);
  assert.equal(calls.tasks, 1);
  assert.equal(calls.recorded.filter((r) => r.kind === "tag").length, 1);
  assert.equal(calls.recorded.filter((r) => r.kind === "task").length, 1);
  assert.equal(calls.completed, true);
});

test("send under approval-first blocks the cursor with a pending action", async () => {
  const steps: AutomationStep[] = [{ kind: "send_message", channel: "email", body: "hi {name}" }];
  const { deps, calls } = makeDeps();
  const out = await advanceEnrollment(enroll(), { id: 7, steps, autoSend: false }, deps);
  assert.equal(out.outcome, "blocked");
  assert.equal(calls.sends, 0, "must not send before approval");
  assert.equal(calls.recorded[0].status, "pending_approval");
  assert.equal(calls.blocked?.stepIndex, 0);
  assert.equal(calls.completed, false);
});

test("send under autoSend with consent sends and continues", async () => {
  const steps: AutomationStep[] = [
    { kind: "send_message", channel: "email", body: "hi" },
    { kind: "add_tag", tag: "messaged" },
  ];
  const { deps, calls } = makeDeps();
  await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(calls.sends, 1);
  assert.deepEqual(calls.tags, ["messaged"]);
  assert.equal(calls.completed, true);
});

test("autoSend send is skipped (not wedged) when contact is blocked", async () => {
  const steps: AutomationStep[] = [
    { kind: "send_message", channel: "email", body: "hi" },
    { kind: "add_tag", tag: "after" },
  ];
  const { deps, calls } = makeDeps({ canContact: async () => ({ ok: false, reason: "do_not_contact" }) });
  await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(calls.sends, 0);
  assert.deepEqual(calls.tags, ["after"], "flow continues past a suppressed send");
  assert.equal(calls.completed, true);
});

test("autoSend send is skipped when no recipient resolves", async () => {
  const steps: AutomationStep[] = [{ kind: "send_message", channel: "sms", body: "hi" }];
  const { deps, calls } = makeDeps({ resolveRecipient: async () => null });
  await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(calls.sends, 0);
  assert.equal(calls.completed, true);
});

test("autoSend does not re-send when the step's action already exists (idempotent claim)", async () => {
  const steps: AutomationStep[] = [{ kind: "send_message", channel: "email", body: "hi" }];
  // recordAction reports inserted:false → the claim was already made by a prior run.
  const { deps, calls } = makeDeps({ recordAction: async () => ({ id: 1, inserted: false }) });
  await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(calls.sends, 0, "already-claimed step must not send again");
  assert.equal(calls.completed, true);
});

test("canvas-compiled branches: true and false arms run their own steps then converge", async () => {
  // compiled shape: [condition(true→1,false→2), tag(vip)→3, tag(nurture)→3, tag(contacted)→END]
  const steps: AutomationStep[] = [
    { kind: "condition", criteria: { match: "all", conditions: [] }, onFalse: "skip_to_end", trueNext: 1, falseNext: 2 },
    { kind: "add_tag", tag: "vip", next: 3 },
    { kind: "add_tag", tag: "nurture", next: 3 },
    { kind: "add_tag", tag: "contacted", next: -1 },
  ];
  const t = await (async () => {
    const { deps, calls } = makeDeps({ matchesCondition: async () => true });
    await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
    return calls;
  })();
  assert.deepEqual(t.tags, ["vip", "contacted"]);
  assert.equal(t.completed, true);

  const f = await (async () => {
    const { deps, calls } = makeDeps({ matchesCondition: async () => false });
    await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
    return calls;
  })();
  assert.deepEqual(f.tags, ["nurture", "contacted"]);
  assert.equal(f.completed, true);
});

test("wait with an explicit jump parks the cursor on the jump target", async () => {
  const steps: AutomationStep[] = [
    { kind: "wait", unit: "hours", amount: 2, next: 2 },
    { kind: "add_tag", tag: "never" },
    { kind: "add_tag", tag: "after-wait" },
  ];
  const { deps, calls } = makeDeps();
  const out = await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(out.outcome, "waiting");
  assert.equal(calls.waiting?.nextIndex, 2);
});

test("malformed jumps trip the hop guard instead of spinning forever", async () => {
  // next points at itself — the compiler can't produce this, but the engine
  // must still fail loudly rather than loop.
  const steps: AutomationStep[] = [{ kind: "add_tag", tag: "loop", next: 0 }];
  const { deps } = makeDeps();
  await assert.rejects(
    () => advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps),
    /hops/,
  );
});

test("goal met exits before any step runs — no send, no tag, outcome exited", async () => {
  const steps: AutomationStep[] = [
    { kind: "send_message", channel: "email", body: "hi" },
    { kind: "add_tag", tag: "should-not-run" },
  ];
  let exitedReason: string | null = null;
  const { deps, calls } = makeDeps({
    goalMet: () => true,
    exit: async (_id, reason) => {
      exitedReason = reason;
    },
  });
  const out = await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(out.outcome, "exited");
  assert.equal(exitedReason, "goal_met");
  assert.equal(calls.sends, 0, "goal exit must pre-empt every step effect");
  assert.deepEqual(calls.tags, []);
  assert.equal(calls.completed, false);
});

test("goal absent (goalMet undefined) → runs normally", async () => {
  const steps: AutomationStep[] = [{ kind: "add_tag", tag: "ran" }];
  const { deps, calls } = makeDeps();
  const out = await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(out.outcome, "completed");
  assert.deepEqual(calls.tags, ["ran"]);
});

test("split: A rides trueNext, B rides falseNext; the roll is recorded", async () => {
  // split(→1 for A, →2 for B); each arm tags then ends.
  const steps: AutomationStep[] = [
    { kind: "split", percentA: 50, trueNext: 1, falseNext: 2 },
    { kind: "add_tag", tag: "A", next: -1 },
    { kind: "add_tag", tag: "B", next: -1 },
  ];
  // percentA 100 forces branch A for any id.
  const allA: AutomationStep[] = [{ ...steps[0], percentA: 100 } as AutomationStep, steps[1], steps[2]];
  const { deps, calls } = makeDeps();
  await advanceEnrollment(enroll(), { id: 7, steps: allA, autoSend: true }, deps);
  assert.deepEqual(calls.tags, ["A"]);
  const split = calls.recorded.find((r) => r.kind === "split");
  assert.ok(split, "the split roll is recorded as an action");
  assert.equal(split!.payload.branch, "a");

  // percentA 0 forces branch B.
  const allB: AutomationStep[] = [{ ...steps[0], percentA: 0 } as AutomationStep, steps[1], steps[2]];
  const b = makeDeps();
  await advanceEnrollment(enroll(), { id: 7, steps: allB, autoSend: true }, b.deps);
  assert.deepEqual(b.calls.tags, ["B"]);
});

test("split is deterministic per enrollment and spreads ~50/50", async () => {
  const steps: AutomationStep[] = [
    { kind: "split", percentA: 50, trueNext: 1, falseNext: 2 },
    { kind: "add_tag", tag: "A", next: -1 },
    { kind: "add_tag", tag: "B", next: -1 },
  ];
  let a = 0;
  const branchFor = async (enrollmentId: number) => {
    const { deps, calls } = makeDeps();
    await advanceEnrollment(
      { id: enrollmentId, automationId: 7, customerKey: `c${enrollmentId}@x.com`, currentStepIndex: 0 },
      { id: 7, steps, autoSend: true },
      deps,
    );
    return calls.tags[0];
  };
  for (let i = 1; i <= 1000; i++) if ((await branchFor(i)) === "A") a++;
  assert.ok(a > 400 && a < 600, `expected ~50/50, got ${a}/1000 on A`);
  // Same enrollment id → same branch, every time.
  const first = await branchFor(42);
  assert.equal(await branchFor(42), first);
  assert.equal(await branchFor(42), first);
});
test("buildCapChecker: caps at max, counts intra-tick allows, exempts bypass", async () => {
  const check = buildCapChecker({ maxSends: 2 }, new Set([99]), new Map([["a@x.com", 1]]));
  assert.deepEqual(await check(1, "a@x.com"), { ok: true }); // 1 → 2
  assert.deepEqual(await check(1, "a@x.com"), { ok: false }); // at cap
  assert.deepEqual(await check(99, "a@x.com"), { ok: true }); // exempt automation
  assert.deepEqual(await check(99, "a@x.com"), { ok: true }); // exempt never consumes
  assert.deepEqual(await check(1, "b@x.com"), { ok: true }); // fresh customer
  assert.deepEqual(await check(1, "b@x.com"), { ok: true });
  assert.deepEqual(await check(1, "b@x.com"), { ok: false }); // hit cap mid-tick
});

test("FREQUENCY CAP: a capped auto-send skips with the reason and the flow continues", async () => {
  const steps: AutomationStep[] = [
    { kind: "send_message", channel: "email", body: "hi" },
    { kind: "add_tag", tag: "after" },
  ];
  const { deps, calls } = makeDeps({ checkFrequencyCap: async () => ({ ok: false }) });
  const out = await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(out.outcome, "completed");
  assert.equal(calls.sends, 0, "capped send must not deliver");
  const send = calls.recorded.find((r) => r.kind === "send");
  assert.equal(send?.status, "approved", "claimed first (claim-first invariant)");
  assert.ok(calls.tags.includes("after"), "flow continues past the capped step");
});

test("FREQUENCY CAP: absent dep = identical behavior (send fires)", async () => {
  const steps: AutomationStep[] = [{ kind: "send_message", channel: "email", body: "hi" }];
  const { deps, calls } = makeDeps();
  await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(calls.sends, 1);
});

test("EXIT RULE: exits at wake with reason before any effect; goal wins when both match", async () => {
  const steps: AutomationStep[] = [{ kind: "send_message", channel: "email", body: "hi" }];
  const exits: string[] = [];
  const { deps, calls } = makeDeps({
    exitRuleMet: () => true,
    goalMet: () => false,
    exit: async (_id, reason) => {
      exits.push(reason);
    },
  });
  const out = await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, deps);
  assert.equal(out.outcome, "exited");
  assert.deepEqual(exits, ["exit_rule"]);
  assert.equal(calls.recorded.length, 0, "no effect before the exit");

  const both = makeDeps({
    exitRuleMet: () => true,
    goalMet: () => true,
    exit: async (_id, reason) => {
      exits.push(reason);
    },
  });
  await advanceEnrollment(enroll(), { id: 7, steps, autoSend: true }, both.deps);
  assert.equal(exits[1], "goal_met", "conversion outranks suppression");
});
