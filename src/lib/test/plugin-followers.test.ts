import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * A plugin's switch has to reach the screens that only POINT at it.
 *
 * plugin-gate-manifest.test.ts covers a plugin's own pages and routes. This is
 * the other half: core screens that stay on but link into a plugin, or carry
 * one of its buttons. Switching Companies off and leaving every order row
 * linking to a "plugin is turned off" card is the feature half-removed.
 *
 * Static scans, like the manifest: they prove the switch is CONSULTED, and the
 * pure helper they funnel through (company-links.ts) has its own behaviour test.
 */

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

/** Files allowed to build a `/companies/<name>` link without companyHref(). */
const COMPANY_LINK_BUILDERS: Record<string, string> = {
  "lib/crm/company-links.ts": "the helper itself",
  "app/api/search/route.ts": "builds two company links, both only while Companies is on — each asserted below",
  "lib/crm/notes.ts":
    "a note attached to a company keeps its link, exactly as a note attached to a deal does; the page behind it says the plugin is off",
  "app/api/notes/route.ts": "the same note → entity link, built for the note that was just saved",
};

test("no core screen builds a company link by hand", () => {
  const offenders: string[] = [];
  for (const file of sourceFiles(SRC)) {
    const rel = path.relative(SRC, file).split(path.sep).join("/");
    // The plugin's own pages and components may link among themselves freely.
    if (rel.startsWith("app/companies/") || rel.startsWith("components/companies/")) continue;
    if (rel in COMPANY_LINK_BUILDERS) continue;
    if (/[`"']\/companies\/\$\{/.test(fs.readFileSync(file, "utf8"))) offenders.push(rel);
  }
  assert.deepEqual(
    offenders,
    [],
    "build the link with companyHref(name, companiesEnabled) from @/lib/crm/company-links and render plain text when it returns null",
  );
});

test("the hand-built company link allowances are still needed", () => {
  for (const rel of Object.keys(COMPANY_LINK_BUILDERS)) {
    assert.match(read(rel), /\/companies\/\$\{/, `${rel} no longer builds a company link — remove it from COMPANY_LINK_BUILDERS`);
  }
});

test("search returns no company results while Companies is off", () => {
  const src = read("app/api/search/route.ts");
  assert.match(src, /isPluginEnabled\("companies"\)/, "the search route never asks whether Companies is on");
  // The companies query itself must sit behind the flag, the way deals do.
  assert.match(src, /companiesOn\s*\?\s*c\.query/, "the companies query is not conditional on the plugin");
  // A note attached to a company is the second place this route links into the
  // plugin. Off, that note has no page to land on and must drop out of the
  // results, exactly like a note with no entity at all.
  assert.match(
    src,
    /r\.entity_type === "company" && r\.entity_id && companiesOn/,
    "a note attached to a company still links to /companies while the plugin is off",
  );
  // Exactly the two reviewed above. A third company link in this route has to
  // be looked at before this number changes.
  assert.equal((src.match(/\/companies\/\$\{/g) ?? []).length, 2);
});

test("the header quick-note button follows the Notes board switch", () => {
  const src = read("components/app-shell.tsx");
  assert.match(
    src,
    /enabledPlugins\?\.includes\("notes"\)[\s\S]{0,120}<QuickNoteButton/,
    "the header's standalone quick-note button must render only when the notes plugin is enabled",
  );
});

test("chart explainers on Analytics follow the AI Insights switch", () => {
  const src = read("app/analytics/page.tsx");
  assert.match(src, /isPluginEnabled\("ai-insights"\)/, "the analytics page never asks whether AI Insights is on");
  const total = (src.match(/<ExplainChart /g) ?? []).length;
  const gated = (src.match(/explainOn \? \(?\s*<ExplainChart /g) ?? []).length;
  assert.ok(total > 0, "expected ExplainChart buttons on the analytics page");
  assert.equal(gated, total, `${total - gated} ExplainChart button(s) render regardless of the plugin`);
});

test("the company merge panel on Deduplication follows the Companies switch", () => {
  const src = read("app/contacts/duplicates/page.tsx");
  assert.match(src, /isPluginEnabled\("companies"\)/, "the duplicates page never asks whether Companies is on");
  assert.match(src, /companiesOn \? \(\s*<section>[\s\S]{0,900}<CompanyDedupPanel/, "CompanyDedupPanel renders regardless of the plugin");
});
