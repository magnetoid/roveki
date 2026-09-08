import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseGeneratedAutomation } from "./generate";

const VALID = {
  name: "Win-back — quiet VIPs",
  description: "Re-engage frequent buyers",
  trigger: {
    type: "segment",
    criteria: { match: "all", conditions: [{ field: "frequencyBand", op: "eq", value: "frequent_vip" }] },
  },
  steps: [
    { kind: "send_message", channel: "email", subject: "We've missed you", body: "Hi {{first_name}}…" },
    { kind: "wait", unit: "days", amount: 7 },
    { kind: "condition", criteria: { match: "all", conditions: [{ field: "recencyDays", op: "gte", value: 60 }] }, onFalse: "skip_to_end" },
    { kind: "create_task", title: "Call quiet VIP", priority: "high", dueInDays: 3 },
  ],
};

describe("parseGeneratedAutomation", () => {
  it("parses a clean reply", () => {
    const out = parseGeneratedAutomation(JSON.stringify(VALID));
    assert.equal(out.name, "Win-back — quiet VIPs");
    assert.equal(out.trigger.type, "segment");
    assert.equal(out.steps.length, 4);
    assert.equal(out.steps[0].kind, "send_message");
    assert.equal(out.steps[3].kind, "create_task");
  });

  it("extracts fenced JSON and drops invalid steps/conditions", () => {
    const messy = {
      ...VALID,
      steps: [
        ...VALID.steps,
        { kind: "send_message", channel: "telegram", body: "broadcast — not allowed" }, // channel not allowed
        { kind: "send_message", channel: "email", body: "" }, // empty body
        { kind: "wait", unit: "days", amount: 500 }, // clamped to 90
        { kind: "teleport" }, // unknown kind
      ],
    };
    const out = parseGeneratedAutomation("Here you go:\n```json\n" + JSON.stringify(messy) + "\n```");
    assert.equal(out.steps.length, 5); // 4 valid + clamped wait
    const wait = out.steps[4];
    assert.equal(wait.kind, "wait");
    assert.equal((wait as { amount: number }).amount, 90);
  });

  it("validates event triggers", () => {
    const out = parseGeneratedAutomation(
      JSON.stringify({ ...VALID, trigger: { type: "event", event: "lifecycle_change", toStage: "At-Risk" } }),
    );
    assert.deepEqual(out.trigger, { type: "event", event: "lifecycle_change", toStage: "At-Risk" });
    assert.throws(
      () => parseGeneratedAutomation(JSON.stringify({ ...VALID, trigger: { type: "event", event: "nonsense" } })),
      /valid trigger/,
    );
  });

  it("rejects replies without steps or without JSON", () => {
    assert.throws(() => parseGeneratedAutomation("I can't help with that."), /usable automation/);
    assert.throws(() => parseGeneratedAutomation(JSON.stringify({ ...VALID, steps: [] })), /valid steps/);
  });
});
