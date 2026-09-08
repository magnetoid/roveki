import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COST_OF_GOODS_ENABLED, COST_OF_GOODS_DISABLED_REASON } from "./cost-of-goods";

/**
 * A feature is not "off" because its tab is hidden.
 *
 * The cost importer is a plain authenticated POST to /api/costs/import. Removing
 * the link from the settings strip changes nothing about whether an admin — or a
 * script, or a stale bookmark, or an open browser tab from before the change —
 * can still push a CSV into `product_cost` and turn on margin figures the app
 * cannot yet compute correctly.
 *
 * So the switch has to be enforced in the route, and these tests exist to prove
 * that it is, and that it stays that way. They read the source rather than
 * invoking the handler because the point is structural: the check must be
 * present, and it must sit BEFORE the import runs.
 */

const ROUTE = join(process.cwd(), "src/app/api/costs/import/route.ts");
const source = readFileSync(ROUTE, "utf8");

test("the import endpoint refuses while the switch is off", () => {
  assert.match(
    source,
    /if \(!COST_OF_GOODS_ENABLED\)/,
    "no server-side check in /api/costs/import — hiding the settings tab does not stop a POST",
  );
  assert.match(source, /status: 403/, "the refusal must be an explicit 403, not a silent no-op");
});

test("the refusal happens BEFORE any cost is written", () => {
  const gate = source.indexOf("COST_OF_GOODS_ENABLED");
  const write = source.indexOf("importCostsCsv(");
  assert.ok(gate > -1 && write > -1, "expected both the gate and the import call in this route");
  assert.ok(
    gate < write,
    "the switch is checked AFTER importCostsCsv — the costs would already be in the database",
  );
});

test("turning it back on is one line, and nothing else has to change", () => {
  // Guards against the switch being 'disabled' by gutting the feature instead:
  // if someone deletes the importer rather than flipping the flag, re-enabling
  // silently becomes a rebuild. The route must still call the real import.
  assert.match(source, /importCostsCsv\(/, "the importer must remain wired up behind the switch");
  assert.equal(typeof COST_OF_GOODS_ENABLED, "boolean");
});

test("the reason is specific enough to act on", () => {
  // A disabled feature whose explanation is 'temporarily unavailable' is how a
  // deliberate decision becomes a mystery. The reason has to carry the evidence.
  assert.ok(COST_OF_GOODS_DISABLED_REASON.length > 120, "the reason must actually explain itself");
  assert.match(
    COST_OF_GOODS_DISABLED_REASON,
    /203,916|£0|free/i,
    "the reason should name the measurement that justified switching it off",
  );
});

test("the flag module stays free of server-only imports", () => {
  // It is read by the settings tab strip, which is a client component. An import
  // of the db client here would pull the database into the browser bundle — the
  // reason this lives apart from costs.ts at all.
  const flag = readFileSync(join(process.cwd(), "src/lib/billing/cost-of-goods.ts"), "utf8");
  const imports = [...flag.matchAll(/^\s*import\s.+$/gm)].map((m) => m[0]);
  assert.deepEqual(imports, [], `cost-of-goods.ts must import nothing, found:\n  ${imports.join("\n  ")}`);
});
