import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { buildWhere, hasAnyCondition } from "./evaluate";
import type { Condition, SegmentCriteria } from "./types";

const cond = (): Condition => ({ field: "ordersCount", op: "gt", value: 5 });

describe("hasAnyCondition", () => {
  it("is false for empty criteria", () => {
    assert.equal(hasAnyCondition({ match: "all", conditions: [] }), false);
  });
  it("is false when nested groups are also empty", () => {
    assert.equal(
      hasAnyCondition({ match: "all", conditions: [], groups: [{ match: "any", conditions: [] }] }),
      false,
    );
  });
  it("is true for a top-level condition", () => {
    assert.equal(hasAnyCondition({ match: "all", conditions: [cond()] }), true);
  });
  it("is true when the only condition is inside a nested group", () => {
    assert.equal(
      hasAnyCondition({ match: "any", conditions: [], groups: [{ match: "all", conditions: [cond()] }] }),
      true,
    );
  });
});

describe("buildWhere", () => {
  it("compiles empty criteria to match-nobody (false), never match-all", () => {
    assert.equal(buildWhere({ match: "all", conditions: [] }).where, "false");
    assert.equal(buildWhere({ match: "any", conditions: [], groups: [] }).where, "false");
  });

  it("does not let an empty nested group under OR collapse to match-all", () => {
    const criteria: SegmentCriteria = {
      match: "any",
      conditions: [cond()],
      groups: [{ match: "all", conditions: [] }],
    };
    const { where } = buildWhere(criteria);
    assert.ok(!where.includes(" OR "), `unexpected OR in: ${where}`);
    assert.ok(!/\btrue\b/i.test(where), `unexpected literal true in: ${where}`);
  });

  it("joins conditions with the group operator and collects one param per condition", () => {
    const all = buildWhere({ match: "all", conditions: [cond(), cond()] });
    assert.ok(all.where.includes(" AND "));
    assert.equal(all.params.length, 2);

    const any = buildWhere({ match: "any", conditions: [cond(), cond()] });
    assert.ok(any.where.includes(" OR "));
  });

  it("compiles hasTag to an EXISTS subquery with the tag bound as a param", () => {
    const { where, params } = buildWhere({ match: "all", conditions: [{ field: "hasTag", op: "eq", tag: "VIP" }] });
    assert.ok(where.includes("EXISTS"));
    assert.deepEqual(params, ["VIP"]);
  });

  it("fails an incomplete product condition closed (match nobody), never match-all", () => {
    // notBoughtProduct with no productId would bind NULL and `NOT EXISTS(... = NULL)`
    // is TRUE for every row → whole customer base selected. Must compile to `false`.
    for (const field of ["boughtProduct", "notBoughtProduct", "timesBoughtProduct", "productDueStatus"] as const) {
      const { where, params } = buildWhere({ match: "all", conditions: [{ field, op: "eq", value: 1 }] });
      assert.equal(where, "false", `${field} with no productId should compile to false`);
      assert.equal(params.length, 0, `${field} should bind no params when incomplete`);
    }
  });

  it("fails an incomplete category condition closed (match nobody)", () => {
    for (const field of ["boughtCategory", "notBoughtCategory"] as const) {
      const { where, params } = buildWhere({ match: "all", conditions: [{ field, op: "eq" }] });
      assert.equal(where, "false", `${field} with no categoryId should compile to false`);
      assert.equal(params.length, 0);
    }
  });

  it("still compiles a complete notBoughtProduct condition to a bound NOT EXISTS", () => {
    const { where, params } = buildWhere({
      match: "all",
      conditions: [{ field: "notBoughtProduct", op: "eq", productId: 42 }],
    });
    assert.ok(where.includes("NOT EXISTS"), `expected NOT EXISTS in: ${where}`);
    assert.deepEqual(params, [42]);
  });
});

describe("evaluation with the store switched off", () => {
  after(async () => {
    const { teardownTestDb } = await import("@/lib/test/db");
    await teardownTestDb();
  });

  it("an existing spend condition still evaluates while the store is off", async () => {
    const { installTestDb, resetTestDb } = await import("@/lib/test/db");
    const { pg } = await installTestDb();
    await resetTestDb();
    const settings = await import("@/lib/settings");
    const { matchingKeys } = await import("./evaluate");
    await pg.query(`INSERT INTO customer_metrics (customer_key, total_spent) VALUES ('big@x.com', 150), ('small@x.com', 20)`);
    await settings.mergeCredentials({});
    await settings.setPluginEnabled("store", false);
    try {
      const keys = await matchingKeys({ match: "all", conditions: [{ field: "totalSpent", op: "gt", value: 100 }] });
      assert.deepEqual(keys, ["big@x.com"]);
    } finally {
      await settings.setPluginEnabled("store", true);
    }
  });
});
