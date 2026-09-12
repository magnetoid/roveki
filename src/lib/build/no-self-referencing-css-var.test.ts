import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * NO STYLESHEET MAY DEFINE A CUSTOM PROPERTY IN TERMS OF ITSELF.
 *
 * `html[data-font="lato"] { --font-sans: var(--font-sans); }` looked like a
 * harmless "keep the default" rule. It is a dependency cycle, and the CSS spec
 * resolves a cycle to *invalid at computed-value time*: the property becomes the
 * guaranteed-invalid value, every `var(--font-sans)` reading it falls back to
 * `initial`, and `font-family: initial` is the browser's serif. The entire app
 * shipped in Times for anyone on the default font choice — which is everyone —
 * and nothing errored, because nothing was wrong as far as the parser could see.
 *
 * The rule had been in place since the initial import. It was found by looking
 * at a screenshot, which is not a detection strategy. This is.
 */

const ROOTS = ["src"];
const SELF_REF = /--([a-zA-Z0-9_-]+)\s*:\s*var\(\s*--\1\s*[,)]/g;

/**
 * Two things are cut out before matching. Comments, because the explanation of
 * this very bug quotes it. And `@theme inline { … }`, where `--font-sans:
 * var(--font-sans)` is the documented Tailwind v4 way to say "the utility reads
 * whatever the font loader set". Tailwind does still emit that line into
 * `:root`, so it IS a cycle there — but next/font sets a real `--font-sans` on
 * <html>, which shadows :root for every element in the document, so nothing
 * ever resolves against the cyclic one. The html[data-font] rule was different:
 * it sat ON <html>, beat the font loader's class on specificity, and put the
 * cycle exactly where everything inherits from.
 */
function stripNonCycles(css: string): string {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return noComments.replace(/@theme\s+inline\s*\{[^}]*\}/g, "");
}

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith(".css")) out.push(full);
  }
  return out;
}

test("no CSS custom property is defined as var() of itself", () => {
  const offenders: string[] = [];
  for (const root of ROOTS) {
    for (const file of walk(root)) {
      const css = stripNonCycles(readFileSync(file, "utf8"));
      for (const m of css.matchAll(SELF_REF)) {
        const line = css.slice(0, m.index).split("\n").length;
        offenders.push(`${file}:${line}  --${m[1]}: var(--${m[1]})`);
      }
    }
  }
  assert.deepEqual(offenders, [], `self-referencing custom properties (a cycle → invalid → font falls back to serif):\n  ${offenders.join("\n  ")}`);
});
