import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name) ? [p] : [];
  });
}

test("sync and ingest never ask the store switch", () => {
  const files = [
    path.join(ROOT, "src/lib/pipeline.ts"),
    ...walk(path.join(ROOT, "src/app/api/ingest")),
    path.join(ROOT, "src/app/api/cron/route.ts"),
  ];
  assert.ok(files.length >= 3);
  for (const f of files) {
    const src = code(fs.readFileSync(f, "utf8"));
    assert.ok(!src.includes("isStoreOn("), `${path.relative(ROOT, f)} must not call isStoreOn(`);
    assert.ok(!src.includes('"store")'), `${path.relative(ROOT, f)} must not ask the "store" plugin`);
  }
});
