import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, statSync, readFileSync } from "node:fs";
import path from "node:path";
import { customerMetrics } from "@/db/schema/analytics";

/**
 * `ORDER BY total_spent DESC NULLS LAST` is a bug in every place but one.
 *
 * The column is NOT NULL DEFAULT 0, so NULLS LAST sorts nothing — but Postgres
 * matches a sort to an index by the index's DECLARED ordering, with no reasoning
 * about NOT NULL. The ascending btree read backwards yields DESC NULLS FIRST,
 * which does not satisfy NULLS LAST, so the clause quietly turned every
 * "rank customers by spend" query into a full sort of the customer table. That
 * is the My Day dashboard, the auto-task scan, three assistant tools and three MCP
 * tools — and this test found the last three, which a hand-written sweep missed
 * because it searched for the uppercase spelling and they are lowercase. That is
 * the reason the rule is enforced by enumerating the source rather than by a list.
 *
 * The exception is real and inverts the rule: read through the nullable side of
 * an outer join the column CAN be null, and dropping NULLS LAST would float
 * every unmatched row to the top. So neither "remove them all" nor "add them all"
 * is right, which is exactly the kind of rule a later tidy-up gets wrong.
 *
 * Both directions are asserted. The third test is the important one: it pins the
 * premise. If total_spent ever becomes nullable, every removal above turns into a
 * live ordering bug, and this fails on the schema change rather than in the UI.
 */

/** Files permitted to sort this column NULLS LAST, and why. */
const OUTER_JOIN_SITES: Record<string, string> = {
  "src/lib/crm/companies.ts":
    "company members are LEFT JOINed to customer_metrics — a contact the store has never seen has no metrics row",
};

const SPEND_NULLS_LAST = /(?:\w+\.)?total_spent\s+desc\s+nulls\s+last/i;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (full.endsWith(".ts") && !full.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

const SRC = path.join(process.cwd(), "src");
const sources = walk(SRC).map((f) => ({ rel: path.relative(process.cwd(), f), text: readFileSync(f, "utf8") }));

test("only an outer-join read may sort total_spent NULLS LAST", () => {
  const offenders = sources.filter((s) => SPEND_NULLS_LAST.test(s.text)).map((s) => s.rel);
  const unexpected = offenders.filter((f) => !(f in OUTER_JOIN_SITES));
  assert.deepEqual(
    unexpected,
    [],
    `NULLS LAST on total_spent forces a full sort — the column is NOT NULL, so drop it and let the btree answer the ORDER BY. ` +
      `If a new site genuinely reads it through an outer join, add it to OUTER_JOIN_SITES with the reason.`,
  );
});

test("the outer-join sites still declare NULLS LAST", () => {
  // The reverse guard. Removing it "for consistency" would put every contact
  // with no orders above the company's biggest spender.
  for (const [file, why] of Object.entries(OUTER_JOIN_SITES)) {
    const found = sources.find((s) => s.rel === file);
    assert.ok(found, `${file} is listed as an outer-join site but no longer exists`);
    assert.ok(SPEND_NULLS_LAST.test(found.text), `${file} must keep NULLS LAST: ${why}`);
  }
});

test("total_spent is NOT NULL — the premise the whole sweep rests on", () => {
  assert.equal(
    customerMetrics.totalSpent.notNull,
    true,
    "total_spent became nullable: every plain `ORDER BY total_spent DESC` is now an ordering bug, because Postgres sorts NULLs FIRST under DESC",
  );
});

test("sorting by a genuinely nullable metric keeps NULLS LAST", () => {
  // first_order_at is the counter-example that proves the rule is about the
  // COLUMN, not about the word. It is nullable, dashboard.ts sorts by it, and
  // drizzle/0098_index_pack.sql declares an index that matches DESC NULLS LAST
  // exactly — so here the clause is both correct and free.
  assert.equal(customerMetrics.firstOrderAt.notNull, false);
  const dash = sources.find((s) => s.rel === "src/lib/crm/dashboard.ts");
  assert.ok(dash);
  assert.match(dash.text, /first_order_at\s+DESC\s+NULLS\s+LAST/i);
});
