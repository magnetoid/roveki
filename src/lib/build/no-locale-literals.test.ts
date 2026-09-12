import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * LOCALE, TIMEZONE AND CURRENCY ARE READ FROM lib/format, NEVER WRITTEN INLINE.
 *
 * The project already records a currency and a working timezone, and the store
 * behind it can be in euros, dollars or pounds. Before this guard, 79 sites
 * spelled "en-GB", "Europe/London" or "GBP" by hand — so My Day priced a euro
 * store in pounds, and a store in Dublin bucketed its day on London midnight,
 * while the preference that would have fixed both sat unread.
 *
 * `appLocale()`, `appTimeZone()` and `appCurrency()` are the three reads. The
 * allow-list below is where the literals legitimately live: the module that
 * owns the default, the SQL day-bucketing helpers (whose zone is a data
 * contract with the analytics tables, documented there), the preferences
 * schema's own default, the currency picker, and the automation window's
 * fallback constant.
 */

const ROOTS = ["src"];
const ALLOW = new Set([
  "src/lib/format.ts",
  "src/lib/crm/time-sql.ts",
  "src/lib/crm/project-preferences.ts",
  "src/components/settings/project-preferences-form.tsx",
  "src/lib/automation/send-window.ts",
]);
const LITERALS: [RegExp, string][] = [
  [/"en-GB"/g, 'use appLocale()'],
  [/timeZone:\s*"Europe\/London"/g, "use appTimeZone()"],
  [/(?:\|\||\?\?|=)\s*"GBP"/g, "use appCurrency()"],
];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

test("no source file hard-codes the locale, timezone or currency", () => {
  const offenders: string[] = [];
  for (const root of ROOTS) {
    for (const file of walk(root)) {
      if (ALLOW.has(file) || file.includes("/changelog/")) continue;
      const src = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, "$1");
      for (const [re, fix] of LITERALS) {
        for (const m of src.matchAll(re)) {
          const line = src.slice(0, m.index).split("\n").length;
          offenders.push(`${file}:${line}  ${m[0]}  → ${fix}`);
        }
      }
    }
  }
  assert.deepEqual(offenders, [], `locale literals outside lib/format:\n  ${offenders.join("\n  ")}`);
});
