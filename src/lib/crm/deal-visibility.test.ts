import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/**
 * Deal data is sales+ everywhere, and the plugin flag is not a permission.
 *
 * `support` (rank 1) is refused by /deals, /pipeline and /api/deals, and ⌘K
 * deliberately withholds deal titles and values from them — api/search/route.ts
 * says so in a comment describing this exact bug as one it already fixed. Yet
 * the same omission was live on the contact 360 AND the company 360: both gated
 * only on `isPluginEnabled("deals")`, so walking the contact or company list
 * turned either page into an unrestricted pipeline reader for the one role
 * barred from the pipeline everywhere else. The 2026-08-01 sweep reported the
 * contact page; the company page was found by asking where else the same shape
 * appears, which is what this test now does automatically.
 *
 * A static scan, in the style of single-tenant.test.ts: fetching deals is a
 * grep-able act, so any NEW surface that reads them has to state its role gate
 * or turn this red. It cannot execute an RSC page, so it checks the one thing
 * that is checkable from source — that a role predicate is present at all.
 */

const ROOT = path.join(process.cwd(), "src");

/**
 * Ways a file can end up holding deal CONTENT.
 *
 * The first version listed only the four helpers in lib/crm/deals.ts, and that
 * was not enough: an adversarial review found THREE more leaks the same day
 * this test was written to prevent them.
 *
 *   - /contacts reaches deals through `listCustomers(..., { withDeals })`, so no
 *     helper name appears in the file at all;
 *   - the built-in assistant's list_stuck_deals tool queried the `deals` table with raw SQL;
 *   - both were invisible to a name-based scan.
 *
 * So it matches the DATA, not one route to it: every file naming a deal helper,
 * asking for deals via withDeals, or writing SQL against the deals table.
 */
const DEAL_READERS = [
  "listDealsForCustomer",
  "listDealsForCompany",
  "listBoardDeals",
  "getDealById",
  // Indirect: the contacts list attaches each row's open deal this way.
  "withDeals",
  // Direct SQL, in any casing — how the agent tools read the pipeline.
  "from deals",
  "FROM deals",
  "from(deals)",
];

/** Any of these in the same file counts as declaring a role gate. */
const ROLE_GATE = /atLeastRole\s*\(|ROLE_SETS\.(salesUp|managerUp|adminOnly)|canSeeCommerce\s*\(/;

/**
 * Only SURFACES are scanned — a page, an API route, or an agent tool. Those are
 * the places a specific signed-in person receives data, so those are the places
 * that must decide whether this person may have it.
 *
 * The data layer is exempt by construction: lib/crm/deals.ts, analytics
 * queries, the GDPR sweep and the recompute all read the deals table and none
 * of them has a user to gate on. Requiring a role check there would be
 * meaningless and would train people to add one to silence a test.
 *
 * The built-in assistant's tools used to count as a surface too: they answered
 * a user directly, which is how the pipeline once reached a `support` seat. The
 * assistant has been removed; MCP tools live in a route and are covered by the
 * route leg below.
 */
function isSurface(rel: string): boolean {
  return (
    /^app\/.+\/page\.tsx$/.test(rel) || /^app\/api\/.+\/route\.ts$/.test(rel)
  );
}

/**
 * Surfaces that read a deal WITHOUT needing their own gate, each with the
 * reason. May shrink, never grow without a stated justification.
 */
const EXEMPT: Record<string, string> = {};

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

test("every surface that reads deal content declares a role gate", () => {
  const offenders: string[] = [];
  let scanned = 0;

  for (const file of walk(ROOT)) {
    const rel = path.relative(ROOT, file).split(path.sep).join("/");
    if (EXEMPT[rel] || !isSurface(rel)) continue;
    const src = fs.readFileSync(file, "utf8");
    const reader = DEAL_READERS.find((fn) => src.includes(fn));
    if (!reader) continue;
    scanned++;
    if (!ROLE_GATE.test(src)) offenders.push(`${rel} — calls ${reader}() with no role gate in the file`);
  }

  assert.ok(scanned >= 5, `expected 5+ deal-reading surfaces, found ${scanned} — has the scan stopped matching?`);
  assert.deepEqual(
    offenders,
    [],
    `these read deal titles/values with nothing but (at most) the plugin flag between them and a support seat.\n` +
      `A plugin flag says the FEATURE exists, not that this caller may see it. Gate on\n` +
      `atLeastRole(user.role, "sales") — the same expression as api/search/route.ts — or add a\n` +
      `justified entry to EXEMPT:\n  ${offenders.join("\n  ")}`,
  );
});

test("the exemption list is honest — every entry still reads deals", () => {
  // A stale exemption is a hole nobody can see. If a file stops reading deals,
  // its entry must go, so the list can only ever describe live decisions.
  const dead: string[] = [];
  for (const rel of Object.keys(EXEMPT)) {
    const file = path.join(ROOT, rel);
    if (!fs.existsSync(file)) {
      dead.push(`${rel} — file no longer exists`);
      continue;
    }
    const src = fs.readFileSync(file, "utf8");
    if (!DEAL_READERS.some((fn) => src.includes(fn))) {
      dead.push(`${rel} — no longer reads deals`);
    }
  }
  assert.deepEqual(dead, [], `remove these from EXEMPT:\n  ${dead.join("\n  ")}`);
});
