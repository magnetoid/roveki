// → src/lib/ui/greeting.test.ts (My Day rotating greeting, v0.5.128)
import { test } from "node:test";
import assert from "node:assert/strict";
import { greeting } from "@/lib/ui/greeting";

// A fixed UK-morning instant (09:00 UTC = 10:00 BST in July).
const MORNING = new Date("2026-07-24T09:00:00Z");
// A UK-late-night instant (01:00 BST).
const NIGHT = new Date("2026-07-24T00:00:00Z");

test("morning greeting includes the first name", () => {
  const g = greeting("Marko", MORNING, () => 0);
  assert.equal(g, "Good morning, Marko");
});

test("time of day changes the greeting pool (late night is not 'Good morning')", () => {
  const g = greeting("Marko", NIGHT, () => 0);
  assert.match(g, /Working late, Marko\?/);
});

test("no name yields no dangling comma anywhere in the pool", () => {
  for (let i = 0; i < 9; i++) {
    const g = greeting("", MORNING, () => i / 9);
    assert.doesNotMatch(g, /,\s*$/, `trailing comma in "${g}"`);
    assert.doesNotMatch(g, /,\s*\?/, `comma-before-question in "${g}"`);
    assert.ok(g.length > 0);
  }
});

test('"there" fallback is treated as no name', () => {
  assert.equal(greeting("there", MORNING, () => 0), "Good morning");
});

test("rand at the top of the range stays in bounds (never undefined)", () => {
  const g = greeting("Marko", MORNING, () => 0.999999);
  assert.ok(typeof g === "string" && g.length > 0);
});

test("every pool entry is non-empty and personalized where a name exists", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 9; i++) seen.add(greeting("Sam", MORNING, () => i / 9));
  assert.ok(seen.size >= 5, "the greeting actually rotates across several variants");
  for (const g of seen) assert.ok(g.includes("Sam"), `"${g}" should mention the name`);
});
