import { test } from "node:test";
import assert from "node:assert/strict";
import { patchNodeContent, compileCanvas, linearToCanvas } from "./graph";
import type { AutomationCanvas, AutomationStep, SendMessageStep } from "./types";

/**
 * The email-designer content lane. Its safety story: a content patch may ONLY
 * change subject/body/designed on one send node — compiled length, kinds and
 * jumps must be byte-identical, which is exactly what the append-only lock
 * protects. These tests pin that guarantee.
 */

function canvasWith(): AutomationCanvas {
  // trigger → send(email) → condition → (true: send B / false: end)
  const steps: AutomationStep[] = [
    { kind: "send_message", channel: "email", subject: "Hi", body: "<p>one</p>" },
    { kind: "condition", criteria: { match: "all", conditions: [] }, trueNext: 2, falseNext: -1, onFalse: "skip_to_end" },
    { kind: "send_message", channel: "email", subject: "Again", body: "<p>two</p>" },
  ];
  return linearToCanvas(steps);
}

test("patches only the target node's content; structure identical", () => {
  const canvas = canvasWith();
  const before = compileCanvas(canvas);
  const target = canvas.nodes.find((n) => n.step?.kind === "send_message")!;

  const { canvas: nextCanvas, steps } = patchNodeContent(canvas, target.id, {
    body: "<p>designed</p>",
    designed: true,
  });

  assert.equal(steps.length, before.steps.length);
  for (let i = 0; i < steps.length; i++) {
    const a = before.steps[i] as unknown as Record<string, unknown>;
    const b = steps[i] as unknown as Record<string, unknown>;
    assert.equal(a.kind, b.kind, `kind stable at ${i}`);
    assert.equal(a.next, b.next, `next stable at ${i}`);
    assert.equal(a.trueNext, b.trueNext, `trueNext stable at ${i}`);
    assert.equal(a.falseNext, b.falseNext, `falseNext stable at ${i}`);
  }
  const patched = steps.find((s) => s.kind === "send_message" && (s as SendMessageStep).body === "<p>designed</p>") as
    | SendMessageStep
    | undefined;
  assert.ok(patched, "patched body present in compiled steps");
  assert.equal(patched!.designed, true);
  // Other send step untouched.
  assert.ok(steps.some((s) => s.kind === "send_message" && (s as SendMessageStep).body === "<p>two</p>"));
  // The canvas node carries the same patched step.
  const node = nextCanvas.nodes.find((n) => n.id === target.id)!;
  assert.equal((node.step as SendMessageStep).body, "<p>designed</p>");
});

test("throws on unknown node, trigger node, and non-send node", () => {
  const canvas = canvasWith();
  assert.throws(() => patchNodeContent(canvas, "nope", { body: "x" }), /No step node/);
  const trigger = canvas.nodes.find((n) => n.kind === "trigger")!;
  assert.throws(() => patchNodeContent(canvas, trigger.id, { body: "x" }), /No step node/);
  const cond = canvas.nodes.find((n) => n.step?.kind === "condition")!;
  assert.throws(() => patchNodeContent(canvas, cond.id, { body: "x" }), /message steps/);
});

test("designed flag survives a compile → linearToCanvas round trip", () => {
  const canvas = canvasWith();
  const target = canvas.nodes.find((n) => n.step?.kind === "send_message")!;
  const { steps } = patchNodeContent(canvas, target.id, { designed: true });
  const round = compileCanvas(linearToCanvas(steps));
  assert.equal(round.errors.length, 0);
  const send = round.steps.find((s) => s.kind === "send_message" && (s as SendMessageStep).designed) as
    | SendMessageStep
    | undefined;
  assert.ok(send, "designed flag preserved through round trip");
});
