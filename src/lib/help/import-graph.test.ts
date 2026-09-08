import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, statSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Nothing under src/lib/help/ may reach the database.
 *
 * `pnpm check:bundle` already fails the build if PGlite, the Neon driver, the
 * drizzle adapter or ioredis land in a browser chunk. But it can only run after
 * a full `next build`, and its message is about chunk filenames — you get "there
 * is server code in the client bundle", not "line 3 of this file". This finds it
 * in milliseconds and names the import.
 *
 * It is worth having because this exact mistake has shipped three times in this
 * repo: analytics/queries.ts, crm/preferences.ts and calendar/calendar.ts each
 * held pure constants next to a `getClient()` call, a client component imported
 * the constants, and the entire database stack rode along into the browser. Lint,
 * types, tests and the build all passed. The only symptom was a 2 MB page.
 */

const HELP_DIR = path.join(process.cwd(), "src", "lib", "help");

/** Modules that reach the database, directly or a short hop away. */
const FORBIDDEN = [
  "@/db",
  "@/lib/settings",
  "@/lib/plugins",
  "@/lib/cache",
  "@/lib/redis",
  "@/lib/audit",
  "drizzle-orm",
  "@neondatabase/serverless",
  "@electric-sql/pglite",
  "next/server",
];

/** Imports that are fine anywhere here: pure data or types. */
const ALLOWED = ["@/lib/roles", "@/lib/ui/metric-help"];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (full.endsWith(".ts") && !full.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

/** Every import specifier in a file, with whether it is type-only. */
function imports(src: string): { spec: string; typeOnly: boolean; line: number }[] {
  const out: { spec: string; typeOnly: boolean; line: number }[] = [];
  const lines = src.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*import\s+(type\s+)?(?:[^"']*?from\s*)?["']([^"']+)["']/.exec(lines[i]);
    if (m) out.push({ spec: m[2], typeOnly: Boolean(m[1]), line: i + 1 });
  }
  return out;
}

test("no help module imports anything that reaches the database", () => {
  const bad: string[] = [];
  for (const file of walk(HELP_DIR)) {
    // *.server.ts is the declared boundary: only server components import it.
    if (file.endsWith(".server.ts")) continue;
    const rel = path.relative(process.cwd(), file);
    for (const { spec, typeOnly, line } of imports(readFileSync(file, "utf8"))) {
      // `import type` is erased before anything is emitted — it cannot pull a
      // runtime module into any bundle.
      if (typeOnly) continue;
      if (ALLOWED.includes(spec)) continue;
      if (FORBIDDEN.some((f) => spec === f || spec.startsWith(`${f}/`))) {
        bad.push(`${rel}:${line} imports "${spec}"`);
      }
    }
  }
  assert.deepEqual(
    bad,
    [],
    `these would drag the database into a browser bundle:\n  ${bad.join("\n  ")}\n` +
      `Put anything needing the request in a *.server.ts file instead.`,
  );
});

test("the content files import nothing but their own types", () => {
  // Stricter than the rule above, and deliberately so: an article body is pure
  // data. The moment one of them needs a helper, that helper becomes a
  // dependency of every page rendering any article.
  const contentDir = path.join(HELP_DIR, "content");
  const bad: string[] = [];
  for (const file of walk(contentDir)) {
    const rel = path.relative(process.cwd(), file);
    for (const { spec, line } of imports(readFileSync(file, "utf8"))) {
      if (spec !== "../types" && spec !== "./types") bad.push(`${rel}:${line} imports "${spec}"`);
    }
  }
  assert.deepEqual(bad, [], `content files must import only ../types:\n  ${bad.join("\n  ")}`);
});

test("the guard itself works — it would catch a real offender", () => {
  // A test that can only pass is not a test. Prove the matcher fires.
  const sample = `import { getClient } from "@/db";\nimport type { Foo } from "@/lib/settings";\n`;
  const found = imports(sample);
  assert.equal(found.length, 2);
  assert.equal(found[0].typeOnly, false);
  assert.equal(found[1].typeOnly, true);
  assert.ok(FORBIDDEN.some((f) => found[0].spec === f), "a bare @/db import must be caught");
});
