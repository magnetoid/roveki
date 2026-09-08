import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseInsights } from "./call-insights";

describe("parseInsights", () => {
  it("parses a clean JSON reply", () => {
    const out = parseInsights(
      JSON.stringify({
        summary: "Client asked about the vitamin C serum restock and pricing.",
        sentiment: "positive",
        actionItems: [{ title: "Send updated price list", priority: "high", dueInDays: 2 }],
        followUp: { subject: "Price list", body: "Hi Sarah, as promised…" },
      }),
    );
    assert.ok(out);
    assert.equal(out.sentiment, "positive");
    assert.equal(out.actionItems.length, 1);
    assert.equal(out.actionItems[0].priority, "high");
    assert.equal(out.followUp?.subject, "Price list");
  });

  it("extracts JSON wrapped in prose/fences and defaults bad fields", () => {
    const out = parseInsights(
      'Sure! Here is the analysis:\n```json\n{"summary":"Short chat about delivery.","sentiment":"excited","actionItems":[{"title":"Check courier","priority":"urgent","dueInDays":99},{"title":""}],"followUp":null}\n```',
    );
    assert.ok(out);
    assert.equal(out.sentiment, "neutral"); // unknown sentiment → neutral
    assert.equal(out.actionItems.length, 1); // empty-title item dropped
    assert.equal(out.actionItems[0].priority, "normal"); // unknown priority → normal
    assert.equal(out.actionItems[0].dueInDays, 30); // clamped
    assert.equal(out.followUp, null);
  });

  it("rejects replies without a summary or without JSON", () => {
    assert.equal(parseInsights("I could not analyze this call."), null);
    assert.equal(parseInsights('{"sentiment":"positive"}'), null);
  });

  it("caps action items at five", () => {
    const items = Array.from({ length: 9 }, (_, i) => ({ title: `Item ${i}`, priority: "low", dueInDays: 1 }));
    const out = parseInsights(JSON.stringify({ summary: "s", sentiment: "neutral", actionItems: items, followUp: null }));
    assert.equal(out?.actionItems.length, 5);
  });
});
