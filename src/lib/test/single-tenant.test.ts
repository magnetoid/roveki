import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_ORG_ID, DEFAULT_PROJECT_ID } from "@/db/schema";

/**
 * The app is SINGLE-TENANT (charter, 2026-08-01). This is the tripwire.
 *
 * The multi-tenant pivot got exactly one phase in: `org_id`/`project_id` on 73
 * tables, plus the organizations / projects / org_members tables. The layer that
 * was supposed to make isolation real — Postgres RLS — was never built, and the
 * pivot was then dropped. So the columns present the shape of tenancy with none
 * of the enforcement.
 *
 * That combination is worse than having neither. Someone reading the schema sees
 * scope columns and reasonably concludes the app partitions data; it does not.
 * A second organization or project row would not isolate anything — every query
 * in the app is unfiltered, so the new tenant would read and write the existing
 * customer's orders, contacts and revenue. Nothing would raise an error, because
 * from the database's point of view nothing is wrong.
 *
 * Hence a STATIC source scan rather than a runtime check: by the time a second
 * org exists at runtime, the data has already merged. This fails the build the
 * moment someone starts writing provisioning code, which is the point at which
 * the RLS conversation has to happen first.
 *
 * If multi-tenancy is genuinely wanted later, this test failing is the intended
 * outcome — delete it as part of a change that adds real isolation, not to make
 * a build green.
 */

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Files allowed to name the tenant tables, each for a reason that is not provisioning. */
const ALLOWED = new Set([
  "db/schema/_core.ts", // the definitions themselves
  "db/schema/auth.ts", // org_members definition
  "db/schema/index.ts", // barrel re-export
  "lib/test/db.ts", // seeds the ONE default org/project for tests
  "lib/backup/core.ts", // restore ordering — must name them to restore them
  "lib/auth/users.ts", // enrolls each user in the single default org
  "lib/test/single-tenant.test.ts", // this file
]);

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else if (/\.tsx?$/.test(entry.name)) out.push(p);
  }
  return out;
}

const files = walk(SRC).map((abs) => ({
  rel: path.relative(SRC, abs).split(path.sep).join("/"),
  src: fs.readFileSync(abs, "utf8"),
}));

test("nothing provisions a second organization or project", () => {
  // Writes only. Reading these tables is harmless; creating rows is not.
  const WRITE = /\b(?:insert\s*\(\s*(?:organizations|projects)\b|INSERT\s+INTO\s+(?:organizations|projects)\b)/i;
  const offenders = files.filter((f) => !ALLOWED.has(f.rel) && WRITE.test(f.src)).map((f) => f.rel);
  assert.deepEqual(
    offenders,
    [],
    `these create organization/project rows, but the app is single-tenant with NO RLS — a second ` +
      `tenant would silently share the first one's data. Add real isolation (RLS) before this:\n  ` +
      offenders.join("\n  "),
  );
});

test("the allow-list stays honest — every entry still exists", () => {
  const known = new Set(files.map((f) => f.rel));
  for (const rel of ALLOWED) {
    assert.ok(known.has(rel), `single-tenant allow-list names a file that no longer exists: ${rel}`);
  }
});

test("scope columns default to the one tenant, so an unscoped insert cannot escape it", () => {
  // Every one of the 73 tables carrying projectScope() relies on these defaults;
  // no call site passes orgId/projectId explicitly. If a default ever changed to
  // something computed, rows would start landing outside the single tenant.
  assert.equal(DEFAULT_ORG_ID, "default");
  assert.equal(DEFAULT_PROJECT_ID, "default");
});

test("no query filters on tenant scope — the columns are inert, not load-bearing", () => {
  // If someone starts filtering by scope, the columns stop being vestigial and
  // the "it's safe because nothing reads them" reasoning above silently expires.
  // Schema definitions, upsert conflict targets and backup/restore are exempt:
  // a composite unique index on (project_id, x) is how the tables are shaped
  // today, not a tenancy decision.
  const FILTER = /\bwhere\s*\([^)]*\b(?:eq|inArray)\s*\(\s*\w+\.(?:orgId|projectId)\b/;
  const offenders = files
    .filter((f) => !f.rel.startsWith("db/schema/") && !ALLOWED.has(f.rel) && FILTER.test(f.src))
    .map((f) => f.rel);
  assert.deepEqual(
    offenders,
    [],
    `these filter queries by tenant scope, implying isolation the app does not have:\n  ` + offenders.join("\n  "),
  );
});
