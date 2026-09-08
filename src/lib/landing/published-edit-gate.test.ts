import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A PUBLISH GATE THAT ONLY GUARDS PUBLISHING IS NOT A GATE.
 *
 * Publishing a landing page is manager-only, and so is deleting one. Editing
 * was salesUp and never read the row — so any sales seat could take a page a
 * manager had already published and rewrite its html, css and slug. /p/[slug]
 * is force-dynamic and injects html and css with dangerouslySetInnerHTML, so
 * the rewrite is live on the public brand domain on the next request, and
 * repointing the slug 404s the URL sitting in a running campaign. The page's
 * own lead form collects name, email and company.
 *
 * The rule was written down, but only client-side: the builder redirects away
 * from a published page. The GrapesJS designer and the detail page's Settings
 * tab (which edits the slug) do not, and neither would stop a direct PATCH.
 *
 * Asserted against the route SOURCE because the alternative — standing up
 * Auth.js sessions for four roles — tests the framework, not this rule. The
 * risk of a source assertion is a guard that matches its own comment, so this
 * one requires the three parts that have to co-occur: read the row, test
 * `published`, and require manager.
 */

const ROUTE = join(process.cwd(), "src/app/api/landing-pages/[id]/route.ts");

/** Line comments stripped — a rule described in prose must not satisfy it. */
function code(): string {
  return readFileSync(ROUTE, "utf8").replace(/^\s*\/\/.*$/gm, "");
}

/** Just the PATCH handler, so a check living in DELETE can't stand in for it. */
function patchBody(): string {
  const s = code();
  const start = s.indexOf("export async function PATCH");
  assert.ok(start >= 0, "PATCH handler not found — did the route move?");
  const next = s.indexOf("export async function", start + 10);
  return s.slice(start, next === -1 ? undefined : next);
}

test("PATCH refuses to edit a published page below manager", () => {
  const body = patchBody();
  assert.match(body, /getLandingPage\s*\(/, "it must load the row — the role alone cannot tell you if it is live");
  assert.match(body, /status\s*===\s*"published"/, "…and test that it is published");
  assert.match(body, /atLeastRole\s*\(\s*user\.role\s*,\s*"manager"\s*\)/, "…and require manager to proceed");
  assert.match(body, /status:\s*403/, "…returning 403, not silently ignoring the edit");
});

test("the check runs BEFORE the write", () => {
  // Order is the whole point: checking after updateLandingPage would leave the
  // page rewritten and merely report that it shouldn't have been.
  const body = patchBody();
  const gate = body.indexOf('status === "published"');
  const write = body.indexOf("updateLandingPage(");
  assert.ok(gate >= 0 && write >= 0);
  assert.ok(gate < write, "the published check must precede updateLandingPage");
});

test("publishing and deleting are still manager-only", () => {
  // The gate above is only worth anything if these two stay where they are —
  // if publishing dropped to salesUp, editing a draft and publishing it would
  // reach the same place by the front door.
  const publish = readFileSync(
    join(process.cwd(), "src/app/api/landing-pages/[id]/publish/route.ts"),
    "utf8",
  ).replace(/^\s*\/\/.*$/gm, "");
  assert.match(publish, /ROLE_SETS\.managerUp/, "publishing must stay manager-only");
  const del = code().slice(code().indexOf("export async function DELETE"));
  assert.match(del, /ROLE_SETS\.managerUp/, "deleting must stay manager-only");
});
