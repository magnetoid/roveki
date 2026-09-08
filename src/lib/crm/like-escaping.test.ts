import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { escapeLike } from "./contact-search";

/**
 * Every LIKE pattern built from something a person typed must escape `%` and `_`.
 *
 * The queries are parameterised, so this is not injection — it is about correct
 * RESULTS. `%` is LIKE's wildcard for a run of characters, so an unescaped one
 * turns a substring search into "match everything". escapeLike was written for
 * this, with the comment *"without it, typing '%' matches the entire customer
 * base"* — and then never applied anywhere else. Four more sites built
 * `%${input}%` raw, including the global ⌘K search, which fans that pattern
 * across twelve tables on every keystroke.
 *
 * The same class did real damage elsewhere on the same day: GDPR erasure matched
 * notifications on a percent-ENCODED email, where `@` becomes `%40`, so erasing
 * one person could delete another's records.
 *
 * THE COUNT HAS BEEN WRONG EVERY TIME IT WAS TAKEN BY HAND — first five, then
 * eleven, and this scan still reported all-clear over seven more, because it
 * only knew ONE of the two shapes a LIKE pattern comes in:
 *
 *   in TypeScript   `%${input}%`            — a template literal
 *   in SQL          `ILIKE '%' || $1 || '%'` — concatenated in the query
 *
 * The second has no template to match, so /orders, /companies and the campaign
 * product picker were all unescaped while this file said they were fine. Both
 * shapes are checked below, and both carry a floor near the real count so a
 * matcher going quiet fails instead of passing.
 */

const SRC = join(process.cwd(), "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/**
 * Sites that build a LIKE pattern from something NOT user-typed, so escaping
 * would be noise. Each entry is a claim re-checked by the second test.
 */
const NOT_USER_INPUT: Record<string, string> = {
  "lib/compliance/gdpr.ts": "escapes explicitly via hrefKeyForms() — percent-ENCODED keys, a stricter case handled in-file",
};

test("every LIKE pattern built from typed input is escaped", () => {
  const offenders: string[] = [];
  let seen = 0;

  for (const file of walk(SRC)) {
    const rel = file.replace(`${process.cwd()}/src/`, "");
    const src = readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, "");
    // `%${...}%` inside a template literal — the shape that bites.
    for (const m of src.matchAll(/`%\$\{([^}]*)\}%`/g)) {
      seen += 1;
      if (/escapeLike/.test(m[1])) continue;
      if (NOT_USER_INPUT[rel]) continue;
      offenders.push(`${rel} — \`%\${${m[1].trim()}}%\``);
    }

    // THE SHAPE THIS SCAN COULD NOT SEE. The pattern can equally be assembled in
    // SQL — `ILIKE '%' || $1 || '%'` — where there is no template literal to
    // match, so six live sites across /orders and /companies were unescaped
    // while this test reported all-clear. Typing `%` into the orders box made
    // all five of its ILIKE terms true for every row: 110k orders "matching",
    // and the customer subquery hashing the whole customer base to say so.
    //
    // The pattern is built in SQL but the VALUE is bound in TypeScript, so the
    // escaping has to happen where the parameter is bound. This can't tell which
    // binding feeds which placeholder, so it asks a weaker but honest question:
    // a file that concatenates a LIKE pattern in SQL must mention escapeLike
    // somewhere. A file doing that without it is the bug, every time so far.
    for (const m of src.matchAll(/I?LIKE\s+'%'\s*\|\|/gi)) {
      seen += 1;
      // A CALL, not a mention. The first version of this tested `/escapeLike/`
      // against the file, which the leftover `import { escapeLike }` satisfied —
      // so deleting the actual escaping left the guard green. Caught by removing
      // the call and watching this test pass, which is the only way these are
      // ever caught.
      if (/escapeLike\s*\(/.test(src)) continue;
      if (NOT_USER_INPUT[rel]) continue;
      offenders.push(`${rel} — ${m[0]} … (pattern built in SQL, nothing in this file escapes the bound value)`);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `These build a LIKE pattern from unescaped input, so a "%" in the box matches everything:\n  ${offenders.join("\n  ")}`,
  );

  // A scan that finds nothing passes while checking nothing — the failure mode
  // that let notify-coverage report all-clear over a regex that matched no call
  // sites at all. Five such patterns exist today.
  // Both shapes counted: 11 template-literal sites + 6 SQL-concatenation sites
  // when this was widened. A floor far below the real count is barely a floor —
  // it was `>= 4` against 11, so the matcher could go two-thirds blind and still
  // pass, which is how the second shape stayed invisible.
  assert.ok(seen >= 15, `expected the scan to find both LIKE shapes (17 today), found ${seen}`);
});

test("the exemption list is honest — every entry still exists and still needs it", () => {
  const stale = Object.keys(NOT_USER_INPUT).filter((rel) => {
    try {
      return !/`%\$\{|LIKE|like/.test(readFileSync(join(SRC, rel), "utf8"));
    } catch {
      return true; // file gone
    }
  });
  assert.deepEqual(stale, [], `exempted files that no longer build LIKE patterns — delete them: ${stale.join(", ")}`);
});

test("escapeLike neutralises every LIKE metacharacter", () => {
  assert.equal(escapeLike("%"), "\\%");
  assert.equal(escapeLike("_"), "\\_");
  assert.equal(escapeLike("\\"), "\\\\");
  assert.equal(escapeLike("jane%40x.com"), "jane\\%40x.com", "the percent-encoded-email case");
  assert.equal(escapeLike("ordinary text"), "ordinary text", "normal input is untouched");
});
