import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * NO SOURCE FILE MAY CONTAIN A RAW NUL BYTE.
 *
 * Four did, all for good reasons — a composite map key in crm/merge.ts, a dedup
 * key in gtasks/sync.ts, an "unset" sentinel in rich-text-editor.tsx and a binary
 * fixture in backup/blob.test.ts. NUL is a sound separator there: it cannot occur
 * in the values being joined.
 *
 * The problem is writing it as a RAW byte rather than the \u0000 escape. One
 * NUL makes file(1) classify the whole file as `data`, and **grep silently skips
 * binary files unless you pass -a**. Not an error, not a warning — the file simply
 * is not searched, and the search reports success.
 *
 * That is not hypothetical. While removing a feature from this codebase, a
 * tree-wide grep for its table name came back clean while crm/merge.ts still
 * referenced it; the gate caught it seven failing tests later. Every audit, every
 * codemod and every "is this still used?" check has the same blind spot, and the
 * failure mode is the worst kind — a confident all-clear.
 *
 * The escape is the identical character at runtime. There is no cost to it.
 */

const ROOTS = ["src", "scripts", "drizzle"];
const EXT = /\.(ts|tsx|js|jsx|mjs|mts|css|json|sql|md)$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (EXT.test(entry)) out.push(full);
  }
  return out;
}

test("no source file contains a raw NUL byte", () => {
  const files = ROOTS.flatMap((r) => {
    try {
      return walk(join(process.cwd(), r));
    } catch {
      return []; // a root that doesn't exist here is not a failure
    }
  });

  // The floor: a scan that walks nothing passes while checking nothing — the
  // exact shape this codebase has spent releases removing from its guards.
  assert.ok(files.length >= 500, `expected to walk the source tree, found ${files.length} files`);

  const offenders = files
    .filter((f) => readFileSync(f).includes(0))
    .map((f) => f.replace(`${process.cwd()}/`, ""));

  assert.deepEqual(
    offenders,
    [],
    "these contain a raw NUL byte, so grep skips them without -a and any tree-wide " +
      "search over them silently reports all-clear. Write it as the \u0000 escape " +
      "instead — identical at runtime, and the file stays plain text:\n  " +
      offenders.join("\n  "),
  );
});

test("the escape really is the same character", () => {
  // The whole fix rests on this equivalence, so it is asserted rather than
  // assumed — if it were false, the four call sites changed behaviour.
  assert.equal("\u0000", String.fromCharCode(0));
  assert.equal("\u0000".length, 1);
  assert.equal(`a\u0000b`, ["a", "b"].join(String.fromCharCode(0)));
});
