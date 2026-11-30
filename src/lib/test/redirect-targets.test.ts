import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A redirect has to land somewhere.
 *
 * next.config.ts keeps old URLs alive by redirecting them to the page that
 * replaced them. When that page is later deleted the redirect keeps working —
 * it now sends a bookmark, permanently, to a 404. That happened to /copilot:
 * it pointed at the built-in assistant's page, and survived the assistant.
 *
 * So every redirect destination must be a route the app actually serves.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const APP_DIR = path.join(ROOT, "src", "app");

/** Does src/app serve a page at this static path prefix? */
function served(dest: string): boolean {
  // "/contacts/:path*" → "/contacts"; a parameterised tail is the page's business.
  const fixed = dest.split("/").filter((s) => s && !s.startsWith(":"));
  let dir = APP_DIR;
  for (const seg of fixed) {
    dir = path.join(dir, seg);
    if (!fs.existsSync(dir)) return false;
  }
  const hasPage = (d: string): boolean =>
    fs.readdirSync(d, { withFileTypes: true }).some((e) => (e.isDirectory() ? hasPage(path.join(d, e.name)) : e.name === "page.tsx"));
  return hasPage(dir);
}

test("every redirect in next.config.ts lands on a page that exists", () => {
  const config = fs.readFileSync(path.join(ROOT, "next.config.ts"), "utf8");
  const destinations = [...config.matchAll(/destination: "(\/[^"]*)"/g)].map((m) => m[1]);
  assert.ok(destinations.length >= 1, "expected to find redirects in next.config.ts");
  const dead = destinations.filter((d) => !served(d));
  assert.deepEqual(dead, [], "these redirects send old links to a page that no longer exists — remove or re-point them");
});
