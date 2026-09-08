import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { compileCanvas, linearToCanvas, validateCanvas } from "./graph";
import { END_JUMP, type AutomationCanvas, type AutomationStep, type ConditionStep, type SplitStep } from "./types";

const send = (body: string): AutomationStep => ({ kind: "send_message", channel: "email", body });
const tag = (t: string): AutomationStep => ({ kind: "add_tag", tag: t });
const cond = (): ConditionStep => ({ kind: "condition", criteria: { logic: "and", rules: [] } as never, onFalse: "skip_to_end" });
const split = (percentA = 50): AutomationStep => ({ kind: "split", percentA });

function canvas(nodes: AutomationCanvas["nodes"], edges: AutomationCanvas["edges"]): AutomationCanvas {
  return { nodes, edges };
}

describe("validateCanvas", () => {
  it("requires exactly one trigger", () => {
    const errs = validateCanvas(canvas([{ id: "a", kind: "add_tag", step: tag("x"), x: 0, y: 0 }], []));
    assert.ok(errs.some((e) => e.message.includes("Trigger")));
  });
  it("rejects cycles", () => {
    const errs = validateCanvas(
      canvas(
        [
          { id: "t", kind: "trigger", x: 0, y: 0 },
          { id: "a", kind: "add_tag", step: tag("x"), x: 0, y: 0 },
          { id: "b", kind: "add_tag", step: tag("y"), x: 0, y: 0 },
        ],
        [
          { id: "1", source: "t", target: "a" },
          { id: "2", source: "a", target: "b" },
          { id: "3", source: "b", target: "a" },
        ],
      ),
    );
    assert.ok(errs.some((e) => e.message.includes("loops")));
  });
  it("rejects a node whose kind disagrees with its step's kind", () => {
    // The whole file branches on node.kind, but compileCanvas EMITS from step.kind.
    // A node claiming "add_tag" while carrying a condition step therefore validated
    // clean and compiled to a condition whose true/false handles don't exist — both
    // jumps became END_JUMP, so every enrollment stopped dead there while
    // `unreachable` stayed empty. Only reachable via a crafted API PATCH.
    const errs = validateCanvas(
      canvas(
        [
          { id: "t", kind: "trigger", x: 0, y: 0 },
          { id: "c", kind: "add_tag", step: cond(), x: 0, y: 0 },
          { id: "s", kind: "add_tag", step: tag("x"), x: 0, y: 0 },
        ],
        [
          { id: "1", source: "t", target: "c" },
          { id: "2", source: "c", target: "s" },
        ],
      ),
    );
    assert.ok(
      errs.some((e) => e.nodeId === "c" && /doesn't match/.test(e.message)),
      `expected a kind-mismatch error, got ${JSON.stringify(errs)}`,
    );
  });
  it("accepts a node whose kind matches its step", () => {
    const errs = validateCanvas(
      canvas(
        [
          { id: "t", kind: "trigger", x: 0, y: 0 },
          { id: "a", kind: "add_tag", step: tag("x"), x: 0, y: 0 },
        ],
        [{ id: "1", source: "t", target: "a" }],
      ),
    );
    assert.deepEqual(errs, []);
  });
  it("rejects double branches from one handle", () => {
    const errs = validateCanvas(
      canvas(
        [
          { id: "t", kind: "trigger", x: 0, y: 0 },
          { id: "c", kind: "condition", step: cond(), x: 0, y: 0 },
          { id: "a", kind: "add_tag", step: tag("x"), x: 0, y: 0 },
          { id: "b", kind: "add_tag", step: tag("y"), x: 0, y: 0 },
        ],
        [
          { id: "1", source: "t", target: "c" },
          { id: "2", source: "c", target: "a", handle: "true" },
          { id: "3", source: "c", target: "b", handle: "true" },
        ],
      ),
    );
    assert.ok(errs.some((e) => e.message.includes("one Yes branch")));
  });
});

describe("compileCanvas", () => {
  it("compiles a straight chain with fall-off end", () => {
    const { steps, errors } = compileCanvas(
      canvas(
        [
          { id: "t", kind: "trigger", x: 0, y: 0 },
          { id: "a", kind: "send_message", step: send("hello"), x: 0, y: 0 },
          { id: "b", kind: "add_tag", step: tag("done"), x: 0, y: 0 },
        ],
        [
          { id: "1", source: "t", target: "a" },
          { id: "2", source: "a", target: "b" },
        ],
      ),
    );
    assert.equal(errors.length, 0);
    assert.equal(steps.length, 2);
    assert.equal(steps[0].next, 1);
    assert.equal(steps[1].next, END_JUMP);
  });

  it("compiles real branches: both arms run their own steps", () => {
    const { steps, errors } = compileCanvas(
      canvas(
        [
          { id: "t", kind: "trigger", x: 0, y: 0 },
          { id: "c", kind: "condition", step: cond(), x: 0, y: 0 },
          { id: "yes", kind: "send_message", step: send("vip offer"), x: 0, y: 0 },
          { id: "no", kind: "send_message", step: send("nurture"), x: 0, y: 0 },
          { id: "join", kind: "add_tag", step: tag("contacted"), x: 0, y: 0 },
        ],
        [
          { id: "1", source: "t", target: "c" },
          { id: "2", source: "c", target: "yes", handle: "true" },
          { id: "3", source: "c", target: "no", handle: "false" },
          { id: "4", source: "yes", target: "join" },
          { id: "5", source: "no", target: "join" },
        ],
      ),
    );
    assert.equal(errors.length, 0);
    const c = steps[0] as ConditionStep;
    assert.equal(c.kind, "condition");
    const yesIdx = c.trueNext!;
    const noIdx = c.falseNext!;
    assert.notEqual(yesIdx, noIdx);
    assert.equal((steps[yesIdx] as { body?: string }).body, "vip offer");
    assert.equal((steps[noIdx] as { body?: string }).body, "nurture");
    // both arms converge on the join tag, which ends the flow
    assert.equal(steps[steps[yesIdx].next!].kind, "add_tag");
    assert.equal(steps[yesIdx].next, steps[noIdx].next);
    assert.equal(steps[steps[yesIdx].next!].next, END_JUMP);
  });

  it("compiles a split's A/B arms via the same true/false handles", () => {
    const { steps, errors, order } = compileCanvas(
      canvas(
        [
          { id: "t", kind: "trigger", x: 0, y: 0 },
          { id: "s", kind: "split", step: split(30), x: 0, y: 0 },
          { id: "a", kind: "send_message", step: send("variant A"), x: 0, y: 0 },
          { id: "b", kind: "send_message", step: send("variant B"), x: 0, y: 0 },
        ],
        [
          { id: "1", source: "t", target: "s" },
          { id: "2", source: "s", target: "a", handle: "true" },
          { id: "3", source: "s", target: "b", handle: "false" },
        ],
      ),
    );
    assert.equal(errors.length, 0);
    const s = steps[0] as { kind: string; trueNext?: number; falseNext?: number; percentA?: number };
    assert.equal(s.kind, "split");
    assert.equal(s.percentA, 30);
    assert.equal((steps[s.trueNext!] as { body?: string }).body, "variant A");
    assert.equal((steps[s.falseNext!] as { body?: string }).body, "variant B");
    // order maps step index → canvas node id (powers per-step stats badges).
    assert.deepEqual(order, ["s", "a", "b"]);
  });

  it("rejects a split with two edges off the same handle", () => {
    const errs = validateCanvas(
      canvas(
        [
          { id: "t", kind: "trigger", x: 0, y: 0 },
          { id: "s", kind: "split", step: split(), x: 0, y: 0 },
          { id: "a", kind: "add_tag", step: tag("x"), x: 0, y: 0 },
          { id: "b", kind: "add_tag", step: tag("y"), x: 0, y: 0 },
        ],
        [
          { id: "1", source: "t", target: "s" },
          { id: "2", source: "s", target: "a", handle: "true" },
          { id: "3", source: "s", target: "b", handle: "true" },
        ],
      ),
    );
    assert.ok(errs.some((e) => e.message.includes("one A branch")));
  });

  it("reports unreachable nodes without failing the compile", () => {
    const { steps, unreachable } = compileCanvas(
      canvas(
        [
          { id: "t", kind: "trigger", x: 0, y: 0 },
          { id: "a", kind: "add_tag", step: tag("x"), x: 0, y: 0 },
          { id: "orphan", kind: "add_tag", step: tag("never"), x: 0, y: 0 },
        ],
        [{ id: "1", source: "t", target: "a" }],
      ),
    );
    assert.equal(steps.length, 1);
    assert.deepEqual(unreachable, ["orphan"]);
  });
});

describe("linearToCanvas round-trip", () => {
  it("legacy linear steps survive a canvas round-trip with same semantics", () => {
    const legacy: AutomationStep[] = [send("one"), { ...cond(), onFalse: "skip_next" }, tag("if-true"), send("always")];
    const c = linearToCanvas(legacy);
    const { steps, errors } = compileCanvas(c);
    assert.equal(errors.length, 0);
    assert.equal(steps.length, 4);
    const compiledCond = steps.find((s) => s.kind === "condition") as ConditionStep;
    // skip_next semantics became explicit: false jumps over the tag to the send
    assert.equal((steps[compiledCond.falseNext!] as { body?: string }).body, "always");
    assert.equal((steps[compiledCond.trueNext!] as { tag?: string }).tag, "if-true");
  });

  it("does not emit a phantom edge for END_JUMP (-1) targets", () => {
    // A canvas-built automation saved via the Sequence tab keeps next:-1 on
    // terminal steps and trueNext/falseNext:-1 on END-branching conditions.
    const steps: AutomationStep[] = [
      { ...cond(), trueNext: 1, falseNext: END_JUMP },
      { ...send("only-on-true"), next: END_JUMP },
    ];
    const c = linearToCanvas(steps);
    assert.ok(!c.edges.some((e) => e.target === `s${END_JUMP}`), "no edge should target phantom node s-1");
    assert.equal(validateCanvas(c).length, 0, "canvas with END_JUMP steps must validate cleanly");
  });
});

describe("stripLinearJumps (Sequence-tab jump removal)", () => {
  it("strips next AND both condition and split branch jumps", async () => {
    const { stripLinearJumps } = await import("./store");
    const splitStep: SplitStep = { kind: "split", percentA: 50, trueNext: 3, falseNext: END_JUMP };
    const steps: AutomationStep[] = [
      { ...send("a"), next: 5 },
      { ...cond(), trueNext: 2, falseNext: 9 },
      splitStep,
    ];
    const out = stripLinearJumps(steps) as unknown as Array<Record<string, unknown>>;
    assert.equal(out[0].next, undefined, "next stripped");
    assert.equal(out[1].trueNext, undefined, "condition trueNext stripped");
    assert.equal(out[1].falseNext, undefined, "condition falseNext stripped");
    // Regression: split branch jumps were previously left intact → misrouted enrollments.
    assert.equal(out[2].trueNext, undefined, "split trueNext stripped");
    assert.equal(out[2].falseNext, undefined, "split falseNext stripped");
    assert.equal(out[2].percentA, 50, "split config preserved");
  });
});

describe("isAppendOnly (mid-flow append-only guard)", () => {
  it("allows appending a step that extends a terminal (END) jump — the canvas add case", async () => {
    const { isAppendOnly } = await import("./store");
    const prev: AutomationStep[] = [{ ...send("a"), next: END_JUMP }];
    const next: AutomationStep[] = [{ ...send("a"), next: 1 }, { ...tag("t"), next: END_JUMP }];
    assert.equal(isAppendOnly(prev, next), true);
  });

  it("allows an unchanged save and a linear (jumpless) append", async () => {
    const { isAppendOnly } = await import("./store");
    const prev: AutomationStep[] = [send("a"), tag("t")];
    assert.equal(isAppendOnly(prev, [send("a"), tag("t")]), true);
    assert.equal(isAppendOnly(prev, [send("a"), tag("t"), send("b")]), true);
  });

  it("refuses deletion, content edits, and redirecting an existing real jump", async () => {
    const { isAppendOnly } = await import("./store");
    assert.equal(isAppendOnly([send("a"), tag("t")], [send("a")]), false, "deletion");
    assert.equal(
      isAppendOnly([{ ...send("a"), next: END_JUMP }], [{ ...send("CHANGED"), next: END_JUMP }]),
      false,
      "content edit",
    );
    const prev: AutomationStep[] = [{ ...send("a"), next: 1 }, { ...tag("t"), next: END_JUMP }];
    const next: AutomationStep[] = [{ ...send("a"), next: 2 }, { ...tag("t"), next: END_JUMP }, { ...send("b"), next: END_JUMP }];
    assert.equal(isAppendOnly(prev, next), false, "redirecting a real jump");
  });

  it("extends a condition's terminal branch but refuses redirecting its real branch", async () => {
    const { isAppendOnly } = await import("./store");
    const prev: AutomationStep[] = [{ ...cond(), trueNext: 1, falseNext: END_JUMP }];
    assert.equal(
      isAppendOnly(prev, [{ ...cond(), trueNext: 1, falseNext: 1 }, { ...send("x"), next: END_JUMP }]),
      true,
      "terminal false-branch extended",
    );
    assert.equal(
      isAppendOnly(prev, [{ ...cond(), trueNext: 2, falseNext: END_JUMP }, { ...send("x"), next: END_JUMP }]),
      false,
      "real true-branch redirected",
    );
  });
});
