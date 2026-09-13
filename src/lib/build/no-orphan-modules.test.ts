import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, dirname, relative, resolve, extname } from "node:path";

/**
 * NO MODULE MAY SIT IN THE TREE WITH NOTHING IMPORTING IT.
 *
 * A dead-code sweep found 8 such files — among them a 374-line chart component,
 * a superseded BarList still shadowing the one every page actually uses, and a
 * barrel nobody imported which was the sole reason three more files looked
 * alive. None of it was reachable; all of it was maintained, typechecked, linted
 * and read by anyone trying to understand the codebase.
 *
 * A one-off sweep buys a few months. This makes the next one fail the build.
 *
 * THE HARD PART IS THE FALSE POSITIVES, and they are why this is written as a
 * reachability walk rather than a grep. In a Next.js app most entrypoints are
 * imported by nothing at all — the framework loads page.tsx / route.ts / layout
 * by convention. Anything that treated those as dead would condemn the app.
 * Likewise `src/db/migrate.ts` is invoked by `pnpm db:migrate` (and the container entrypoint) as a SCRIPT PATH
 * (`tsx src/db/migrate.ts`), so it is unimported and absolutely load-bearing:
 * the sweep flagged it, and deleting it would have broken every deploy. It is on
 * the allowlist below with that reason attached, which is the point — an
 * exception has to be written down and justified, not silently tolerated.
 */

const ROOT = resolve(import.meta.dirname, "../../..");
const SRC = join(ROOT, "src");
const EXTS = [".ts", ".tsx"];

/** Filenames Next.js loads by convention — roots of the graph, never imported. */
const NEXT_ENTRY = new Set([
  "page", "layout", "route", "template", "error", "loading", "not-found",
  "default", "global-error", "sitemap", "robots", "manifest", "icon",
  "apple-icon", "opengraph-image", "twitter-image",
]);
/** Root-level files the runtime loads by name. */
const RUNTIME_ENTRY = new Set(["proxy", "middleware", "instrumentation", "instrumentation-client"]);

/**
 * Unimported ON PURPOSE. Each entry must say why, and the list must stay short —
 * it is the pressure valve, not the escape hatch.
 */
const ALLOWED: Record<string, string> = {
  "src/db/migrate.ts":
    "run as a script path by `pnpm db:migrate` and the container entrypoint (tsx src/db/migrate.ts), never imported",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (EXTS.includes(extname(entry))) out.push(full);
  }
  return out;
}

const IMPORT_RE =
  /(?:^|[\s;{(=,])(?:import|export)\s+(?:[\w*{},\s]+\s+from\s+)?["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|require\s*\(\s*["']([^"']+)["']\s*\)/gm;

function specifiers(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(IMPORT_RE)) {
    const s = m[1] ?? m[2] ?? m[3];
    if (s) out.push(s);
  }
  return out;
}

function resolveSpec(spec: string, importer: string, known: Set<string>): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(importer), spec);
  else return null; // bare package
  for (const c of [
    ...EXTS.map((e) => base + e),
    ...EXTS.map((e) => join(base, "index" + e)),
    base,
  ]) {
    const rel = relative(ROOT, c);
    if (known.has(rel)) return rel;
  }
  return null;
}

const isTest = (rel: string) => rel.includes(".test.") || rel.includes("/test/") || rel.endsWith(".d.ts");

test("every module in src/ is reachable from a real entrypoint", () => {
  const files = walk(SRC);
  assert.ok(files.length >= 500, `expected to walk the source tree, found ${files.length} files`);

  const known = new Set(files.map((f) => relative(ROOT, f)));
  const text = new Map(files.map((f) => [relative(ROOT, f), readFileSync(f, "utf8")]));

  const graph = new Map<string, string[]>();
  for (const [rel, t] of text) {
    graph.set(
      rel,
      specifiers(t)
        .map((s) => resolveSpec(s, join(ROOT, rel), known))
        .filter((x): x is string => x !== null),
    );
  }

  // Roots: Next.js conventions, runtime entrypoints, tests, and anything the
  // out-of-tree scripts import.
  const roots = new Set<string>();
  for (const rel of known) {
    const stem = rel.split("/").pop()!.replace(/\.tsx?$/, "");
    if (rel.startsWith("src/app/") && NEXT_ENTRY.has(stem)) roots.add(rel);
    else if (dirname(rel) === "src" && RUNTIME_ENTRY.has(stem)) roots.add(rel);
    else if (isTest(rel)) roots.add(rel);
  }
  const scripts = join(ROOT, "scripts");
  if (existsSync(scripts)) {
    for (const f of walk(scripts)) {
      for (const s of specifiers(readFileSync(f, "utf8"))) {
        const r = resolveSpec(s, f, known);
        if (r) roots.add(r);
      }
    }
  }
  assert.ok(roots.size >= 100, `expected many entrypoints, found ${roots.size} — the walk is broken`);

  const seen = new Set<string>();
  const stack = [...roots];
  while (stack.length) {
    const n = stack.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    for (const d of graph.get(n) ?? []) stack.push(d);
  }

  const orphans = [...known].filter((r) => !seen.has(r) && !isTest(r) && !(r in ALLOWED)).sort();

  assert.deepEqual(
    orphans,
    [],
    "these modules are not reachable from any page, route, script or test — delete them, " +
      "or if something loads them by path rather than by import, add them to ALLOWED with the reason:\n  " +
      orphans.join("\n  "),
  );
});

test("the allowlist is honest: every entry still exists and is still unimported", () => {
  // An allowlist that outlives its entries is how exceptions become permanent.
  const files = walk(SRC);
  const known = new Set(files.map((f) => relative(ROOT, f)));
  for (const [rel, why] of Object.entries(ALLOWED)) {
    assert.ok(known.has(rel), `ALLOWED lists ${rel}, which no longer exists — remove the entry`);
    assert.ok(why.length > 20, `ALLOWED[${rel}] needs a real reason, not "${why}"`);

    const importers = [...known].filter((other) => {
      if (other === rel) return false;
      const t = readFileSync(join(ROOT, other), "utf8");
      return specifiers(t).some((s) => resolveSpec(s, join(ROOT, other), known) === rel);
    });
    assert.deepEqual(
      importers,
      [],
      `${rel} is on the orphan allowlist but ${importers.length} file(s) now import it — drop the exception`,
    );
  }
});
