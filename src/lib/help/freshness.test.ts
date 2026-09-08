import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, statSync, readFileSync } from "node:fs";
import path from "node:path";
import { PLUGINS } from "@/lib/plugins";
import { ROLES } from "@/lib/roles";
import { METRIC_HELP } from "@/lib/ui/metric-help";
import { allArticles } from "./registry";
import { PLUGIN_LABELS, type HelpBlock } from "./types";
import { ungroupedKeys, METRIC_GROUPS } from "./glossary";
import { WP_CREATE_ORDER_MIN_PLUGIN_VERSION, WP_SHIPPING_LINE_MIN_PLUGIN_VERSION } from "@/lib/wp/actions/create-order";
import { WP_PRICE_ORDER_MIN_PLUGIN_VERSION } from "@/lib/wp/actions/price-order";

/**
 * Documentation rots. These tests are the whole reason the guides are data
 * rather than prose in a wiki.
 *
 * This repo has the receipts: README.md, /about and AGENTS.md all describe FOUR
 * roles when there are five, NINE plugins when there are twelve, and link to
 * /playbook, /copilot and /customers/[key] — three routes that no longer exist.
 * Every one of those was correct when written. Nothing failed when they stopped
 * being correct, so nobody found out.
 *
 * So: a doc that names a route, plugin, role or metric that no longer exists
 * fails the build. Importing the real registries is safe — @/lib/plugins reaches
 * the database lazily, inside getClient(), not at module load.
 */

/* ------------------------------- helpers --------------------------------- */

const APP_DIR = path.join(process.cwd(), "src", "app");

/** Every page route the app actually serves, as a matcher. */
function appRoutePatterns(): RegExp[] {
  const patterns: RegExp[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry === "page.tsx") {
        const rel = path.relative(APP_DIR, path.dirname(full));
        const route =
          "/" +
          rel
            .split(path.sep)
            .filter((seg) => seg && !/^\(.*\)$/.test(seg)) // route groups aren't in the URL
            .join("/");
        const source = route
          .replace(/\[\.\.\.[^\]]+\]/g, "@@REST@@")
          .replace(/\[[^\]]+\]/g, "@@SEG@@")
          .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
          .replace(/@@REST@@/g, ".+")
          .replace(/@@SEG@@/g, "[^/]+");
        patterns.push(new RegExp(`^${source === "\\/" ? "/" : source}$`));
      }
    }
  };
  walk(APP_DIR);
  return patterns;
}

/** Is this file nothing but a redirect stub? */
function isRedirectStub(routeDir: string): boolean {
  const file = path.join(APP_DIR, routeDir, "page.tsx");
  try {
    const src = readFileSync(file, "utf8");
    return /redirect\(/.test(src) && src.length < 900;
  } catch {
    return false;
  }
}

/** Every in-app link a guide points at: declared routes, route blocks, and
 *  markdown links inside prose. */
function documentedRoutes(): { href: string; where: string }[] {
  const out: { href: string; where: string }[] = [];
  const push = (href: string, where: string) => {
    const clean = href.split(/[?#]/)[0];
    if (clean.startsWith("/") && !clean.startsWith("/help")) out.push({ href: clean, where });
  };
  const scanText = (text: string, where: string) => {
    for (const m of text.matchAll(/\]\((\/[^)\s]*)\)/g)) push(m[1], where);
  };
  const scanBlock = (b: HelpBlock, where: string) => {
    switch (b.t) {
      case "p":
      case "h":
        scanText(b.text, where);
        break;
      case "bullets":
        b.items.forEach((i) => scanText(i, where));
        break;
      case "steps":
        b.items.forEach((s) => {
          scanText(s.do, where);
          if (s.then) scanText(s.then, where);
          if (s.at) push(s.at, where);
        });
        break;
      case "callout":
        scanText(`${b.title} ${b.text}`, where);
        break;
      case "table":
        b.rows.flat().forEach((c) => scanText(c, where));
        break;
      case "defs":
        b.items.forEach((d) => scanText(d.text, where));
        break;
      case "route":
        push(b.href, where);
        break;
      case "embed":
        break;
    }
  };
  for (const { article, href } of allArticles()) {
    for (const r of article.routes ?? []) push(r, `${href} (routes)`);
    for (const b of article.body) scanBlock(b, href);
  }
  return out;
}

/** All the prose in the corpus, for negative scans. */
function allProse(): { text: string; where: string }[] {
  const out: { text: string; where: string }[] = [];
  for (const { article, href } of allArticles()) {
    out.push({ text: `${article.title} ${article.summary}`, where: href });
    for (const b of article.body) {
      if (b.t === "p" || b.t === "h") out.push({ text: b.text, where: href });
      else if (b.t === "bullets") b.items.forEach((i) => out.push({ text: i, where: href }));
      else if (b.t === "callout") out.push({ text: `${b.title} ${b.text}`, where: href });
      else if (b.t === "defs") b.items.forEach((d) => out.push({ text: d.text, where: href }));
      else if (b.t === "table") b.rows.flat().forEach((c) => out.push({ text: c, where: href }));
      else if (b.t === "steps") b.items.forEach((s) => out.push({ text: `${s.do} ${s.then ?? ""}`, where: href }));
    }
  }
  return out;
}

/* -------------------------------- B1: routes ----------------------------- */

test("every route a guide links to actually exists", () => {
  const patterns = appRoutePatterns();
  const bad: string[] = [];
  for (const { href, where } of documentedRoutes()) {
    if (!patterns.some((re) => re.test(href))) bad.push(`${href}  (in ${where})`);
  }
  assert.deepEqual(bad, [], `guides link to routes that don't exist:\n  ${bad.join("\n  ")}`);
});

test("no guide sends someone to a redirect stub", () => {
  // A stub bounces the reader somewhere else, which reads as the guide being
  // out of date even though the link "works". /invoices and /chat are both
  // stubs today — exactly the trap README fell into.
  const stubs = ["/invoices", "/chat", "/connections", "/settings/connections", "/about"].filter((r) =>
    isRedirectStub(r.slice(1)),
  );
  const bad = documentedRoutes().filter((d) => stubs.includes(d.href));
  assert.deepEqual(
    bad.map((b) => `${b.href} (in ${b.where})`),
    [],
    "link to the real destination rather than a redirect stub",
  );
});

/* -------------------------------- B2: plugins ---------------------------- */

test("every plugin a guide names is a real plugin", () => {
  const real = new Set(PLUGINS.map((p) => p.id));
  const bad: string[] = [];
  for (const { article, href } of allArticles()) {
    for (const g of article.gates ?? []) {
      if (g.kind === "plugin" && !real.has(g.id)) bad.push(`${g.id} (in ${href})`);
    }
  }
  assert.deepEqual(bad, []);
});

test("PLUGIN_LABELS matches the real registry exactly, both ways", () => {
  // The guides can't import @/lib/plugins at runtime (it reaches the database and
  // this data renders in a browser), so the labels are a local copy. A copy that
  // isn't checked is a copy that drifts.
  const real = Object.fromEntries(PLUGINS.map((p) => [p.id, p.name]));
  assert.deepEqual(
    Object.keys(PLUGIN_LABELS).sort(),
    Object.keys(real).sort(),
    "PLUGIN_LABELS is out of step with PLUGINS — add or remove the id in src/lib/help/types.ts",
  );
  for (const [id, name] of Object.entries(PLUGIN_LABELS)) {
    assert.equal(name, real[id], `plugin "${id}" is called "${real[id]}" in the registry, not "${name}"`);
  }
});

/* --------------------------------- B3: roles ----------------------------- */

test("every role a guide names is a real role", () => {
  const real = new Set<string>(ROLES);
  const bad: string[] = [];
  for (const { article, href } of allArticles()) {
    for (const g of article.gates ?? []) {
      if (g.kind === "role" && !real.has(g.min)) bad.push(`${g.min} (in ${href})`);
    }
  }
  assert.deepEqual(bad, []);
});

test("no guide invents a role that doesn't exist", () => {
  // A negative list rather than a positive scan: ordinary English shouldn't trip
  // this, but a confidently-wrong role name reads as fact. "Owner" and "Viewer"
  // are the two most likely imports from other CRMs.
  const invented = ["Owner role", "Viewer role", "Editor role", "Read-only role", "Superuser"];
  const bad: string[] = [];
  for (const { text, where } of allProse()) {
    for (const word of invented) if (text.includes(word)) bad.push(`"${word}" in ${where}`);
  }
  assert.deepEqual(bad, []);
});

/* ------------------------------- glossary -------------------------------- */

test("every metric definition is filed in a glossary group", () => {
  // METRIC_HELP feeds both the hover tooltips and the glossary. A key nobody
  // filed still shows in a tooltip but never appears in the glossary — so the
  // glossary quietly stops being complete.
  assert.deepEqual(
    ungroupedKeys(),
    [],
    "these metrics have a definition but no glossary group — add them in src/lib/help/glossary.ts",
  );
});

test("no glossary group names a metric that has no definition", () => {
  const bad: string[] = [];
  for (const g of METRIC_GROUPS) {
    for (const k of g.keys) if (!METRIC_HELP[k]) bad.push(`${k} (group ${g.id})`);
  }
  assert.deepEqual(bad, []);
});

/* ------------------------- store-plugin versions -------------------------- */

test("the version floors a guide quotes are the ones the code enforces", () => {
  // The guide has to hand-write these: the modules that define them reach
  // settings, audit and next/server, so importing them into content would put
  // the server stack in the client bundle (import-graph.test.ts enforces that).
  //
  // A hand-written copy is fine as long as it's pinned — same deal as
  // PLUGIN_LABELS and ROUTE_GUIDES. Without this, raising a floor in the code
  // leaves the guide telling admins the old number, and the symptom is a feature
  // that "doesn't work" on a plugin build the guide called sufficient.
  //
  // It has already started: the guide said "two features have hard version
  // floors" while the code had three.
  const text = allProse()
    .filter(({ where }) => where.includes("install-the-store-plugin"))
    .map(({ text }) => text)
    .join(" ");
  assert.ok(text.length > 0, "the store-plugin guide disappeared — this test is now vacuous");

  const floors = [
    ["create an order", WP_CREATE_ORDER_MIN_PLUGIN_VERSION],
    ["apply a delivery line", WP_SHIPPING_LINE_MIN_PLUGIN_VERSION],
    ["ask the store for a price", WP_PRICE_ORDER_MIN_PLUGIN_VERSION],
  ] as const;
  const missing = floors.filter(([, v]) => !text.includes(v)).map(([what, v]) => `${what}: ${v}`);
  assert.deepEqual(
    missing,
    [],
    `these enforced version floors aren't in the store-plugin guide:\n  ${missing.join("\n  ")}`,
  );
});
