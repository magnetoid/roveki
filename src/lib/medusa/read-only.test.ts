import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * MEDUSA IS READ-ONLY. Data flows IN and never back (charter non-negotiable,
 * ADR 0030) — the same posture ADR 0007 sets for WooCommerce.
 *
 * This is a test rather than a pattern rule in an ADR because the ADR rules
 * were removed on 2026-09-14; a charter non-negotiable that nothing checks is
 * a comment. The scan is deliberately crude — it looks for the shape of a
 * write, not for a specific client — so it catches a raw `fetch` with a method
 * just as well as a helper that grows one.
 *
 * If a Medusa write path is ever genuinely wanted, this test failing is the
 * intended outcome: it is the point at which the charter conversation has to
 * happen, the way ADR 0026 had to happen for WooCommerce. Deleting it to make a
 * build green is the failure mode it exists to prevent.
 */

const ROOT = "src/lib/medusa";

/** Write-method literals, in the spellings a request actually uses. */
const WRITE_METHOD = /method\s*:\s*["'`](POST|PUT|PATCH|DELETE)["'`]/i;
/** `fetch(url, { method: x })` with the method behind a variable, and the two
 * convenience spellings a client library might expose. */
const WRITE_SHAPE = /\.(post|put|patch|delete)\s*\(|method\s*:\s*\w*(?<!medusa)Method\b/i;

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith(".ts") && !p.endsWith(".test.ts")) out.push(p);
  }
  return out;
}

test("no write HTTP method reaches a Medusa store", () => {
  const offenders: string[] = [];
  for (const file of walk(ROOT)) {
    const src = readFileSync(file, "utf8");
    src.split("\n").forEach((line, i) => {
      // Strip comments: the ADR and the module docs describe writes in prose,
      // and a guard that its own explanation trips is a guard nobody keeps.
      const code = line.replace(/\/\/.*$/, "").replace(/^\s*\*.*$/, "");
      if (WRITE_METHOD.test(code) || WRITE_SHAPE.test(code)) {
        offenders.push(`${file}:${i + 1}  ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(
    offenders,
    [],
    `Medusa is read-only (charter, ADR 0030) — a write method appeared under ${ROOT}:\n  ${offenders.join("\n  ")}`,
  );
});

test("the Medusa client exposes no way to pass a method", () => {
  // The absence has to be structural, not a convention: if `medusaGet` grew a
  // `method` option, every call site becomes a potential write and the scan
  // above would still pass on the client itself.
  const client = readFileSync(join(ROOT, "client.ts"), "utf8");
  const fetchCalls = [...client.matchAll(/fetchWithRetry\([\s\S]{0,400}?\)/g)].map((m) => m[0]);
  assert.ok(fetchCalls.length > 0, "the client makes at least one request");
  for (const call of fetchCalls) {
    assert.ok(!/method/i.test(call), `a Medusa request must not carry a method:\n${call}`);
  }
});
