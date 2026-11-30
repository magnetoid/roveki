import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A build needs a database to exist — even a throwaway one.
 *
 * `next build` prerenders /offline, and the root layout reads the settings
 * table to do it. With DATABASE_URL cleared the app falls back to embedded
 * PGlite, which starts empty, so the build dies on
 * `relation "settings" does not exist` unless it was migrated first.
 *
 * The Dockerfile learned this and migrates before it builds. The CI workflow's
 * browser-smoke job did not, and said in a comment that it made "the same build
 * the image makes" — so that job failed at its Build step on every run for
 * months, and the smoke test it exists to run never ran. Nothing noticed,
 * because the two files could drift apart silently. Now they cannot.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** The text of every build invocation's surrounding step, per file. */
function buildSteps(file: string, splitOn: RegExp): string[] {
  const text = fs.readFileSync(path.join(ROOT, file), "utf8");
  return text.split(splitOn).filter((chunk) => /pnpm build\b/.test(chunk.replace(/^\s*#.*$/gm, "")));
}

function migratesFirst(step: string): boolean {
  const code = step.replace(/^\s*#.*$/gm, "");
  const migrate = code.indexOf("pnpm db:migrate");
  return migrate !== -1 && migrate < code.indexOf("pnpm build");
}

test("the CI workflow migrates a throwaway database before it builds", () => {
  const steps = buildSteps(".github/workflows/ci.yml", /\n\s*- (?=name:|uses:)/);
  assert.ok(steps.length >= 1, "expected to find a `pnpm build` step in ci.yml");
  for (const step of steps) {
    assert.ok(migratesFirst(step), `this CI step builds without migrating first:\n${step.trim()}`);
  }
});

test("the Dockerfile migrates a throwaway database before it builds", () => {
  const steps = buildSteps("Dockerfile", /\n(?=RUN )/);
  assert.ok(steps.length >= 1, "expected to find a `pnpm build` in the Dockerfile");
  for (const step of steps) {
    assert.ok(migratesFirst(step), `this Dockerfile RUN builds without migrating first:\n${step.trim().slice(0, 300)}`);
  }
});
