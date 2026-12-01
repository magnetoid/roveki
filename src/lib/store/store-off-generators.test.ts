import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

let settings: typeof import("@/lib/settings");
let aiSummary: typeof import("@/lib/crm/ai-summary");
let gen: typeof import("@/lib/automation/generate");
let vis: typeof import("@/lib/store/visibility");

before(async () => {
  await installTestDb();
  settings = await import("@/lib/settings");
  aiSummary = await import("@/lib/crm/ai-summary");
  gen = await import("@/lib/automation/generate");
  vis = await import("@/lib/store/visibility");
});
after(async () => {
  aiSummary.__resetAiComplete();
  await teardownTestDb();
});
beforeEach(async () => {
  await resetTestDb();
  await settings.mergeCredentials({});
});

const REORDER_REPLY = JSON.stringify({
  name: "Reorder nudge",
  description: "x",
  trigger: { type: "event", event: "reorder_due" },
  steps: [{ kind: "send_message", channel: "email", subject: "Hi", body: "Hi {{first_name}}" }],
});

function capture(reply: string) {
  const seen: string[] = [];
  aiSummary.__setAiComplete(async (_prompt: string, system: string) => {
    seen.push(system);
    return { text: reply, model: "test" };
  });
  return seen;
}

test("store off: the automation prompt names no store event, condition or order-derived field", async () => {
  const seen = capture(REORDER_REPLY);
  await assert.rejects(gen.generateAutomation("remind them to reorder", { storeOn: false }));
  const prompt = seen[0];
  for (const e of vis.STORE_AUTOMATION_EVENTS) assert.ok(!prompt.includes(e), `prompt must not name event ${e}`);
  for (const f of ["paidOrdersCount", "tenureDays", "avgInterpurchaseDays", "cohortMonth", "recencyDays", "lifecycleStage", "rfmSegment", "totalSpent", "spentInLastDays"]) {
    assert.ok(!prompt.includes(f), `prompt must not name ${f}`);
  }
  assert.ok(prompt.includes("tag_added"), "the tag event stays");
});

test("store off: a reply that uses reorder_due or a store field is rejected", () => {
  assert.throws(() => gen.parseGeneratedAutomation(REORDER_REPLY, false));
  const bySpend = JSON.stringify({
    name: "n", description: "",
    trigger: { type: "segment", criteria: { match: "all", conditions: [{ field: "totalSpent", op: "gte", value: 100 }] } },
    steps: [{ kind: "wait", unit: "days", amount: 2 }],
  });
  assert.throws(() => gen.parseGeneratedAutomation(bySpend, false));
  const byTag = JSON.stringify({
    name: "n", description: "",
    trigger: { type: "segment", criteria: { match: "all", conditions: [{ field: "hasTag", op: "eq", tag: "vip" }] } },
    steps: [{ kind: "wait", unit: "days", amount: 2 }],
  });
  assert.equal(gen.parseGeneratedAutomation(byTag, false).trigger.type, "segment");
});

test("store on: the prompt and parser are unchanged", async () => {
  const seen = capture(REORDER_REPLY);
  const out = await gen.generateAutomation("remind them to reorder");
  assert.equal(out.trigger.type, "event");
  for (const e of vis.STORE_AUTOMATION_EVENTS) assert.ok(seen[0].includes(e));
  assert.ok(seen[0].includes("avgInterpurchaseDays"));
  assert.equal(gen.parseGeneratedAutomation(REORDER_REPLY).trigger.type, "event");
});

test("the segment AI routes refuse while the store is off, after their role check", () => {
  for (const f of ["src/app/api/segments/generate/route.ts", "src/app/api/segments/[id]/strategy/route.ts"]) {
    const src = fs.readFileSync(f, "utf8");
    const role = src.indexOf("requireRole(");
    const guard = src.indexOf('guardPlugin("store")');
    assert.ok(role > -1 && guard > role, `${f} guards the store after the role check`);
  }
});

test("the segments pages hide the AI generator and strategy card while the store is off", () => {
  const list = fs.readFileSync("src/app/segments/page.tsx", "utf8");
  assert.match(list, /storeOn \? <AiSegmentGenerator/);
  const detail = fs.readFileSync("src/app/segments/[id]/page.tsx", "utf8");
  assert.match(detail, /storeOn \? <AiStrategyCard/);
});

test("the automations generate route passes the store state to the generator", () => {
  const src = fs.readFileSync("src/app/api/automations/generate/route.ts", "utf8");
  assert.match(src, /generateAutomation\(description,\s*\{\s*storeOn:\s*await isStoreOn\(\)\s*\}\)/);
});
