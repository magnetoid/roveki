import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const src = fs
  .readFileSync(path.join(process.cwd(), "src/components/app-shell.tsx"), "utf8")
  .replace(/^\s*\/\/.*$/gm, "");

test("the full-screen designer routes are wrapped in PluginsProvider", () => {
  // The designers read useStoreOn(); a bare early return leaves the context at
  // its empty default and the product blocks vanish even with the store on.
  const m = src.match(/\/automation[^\n]*design[^\n]*\.test\(pathname\)\s*\)\s*return\s*([^;]+);/);
  assert.ok(m, "designer-route early return not found");
  assert.match(m[1], /<PluginsProvider enabled=\{enabledPlugins \?\? \[\]\}>\{children\}<\/PluginsProvider>/);
});
