import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGINS } from "@/lib/plugins";

/**
 * Plugin-gate manifest (ADR 0014): a plugin that is switched off must not be
 * reachable. Each plugin declares the page and API path prefixes it owns
 * (`surfaces` in src/lib/plugins.ts); this scan walks src/app and fails when a
 * page or route under a declared prefix does not name that plugin's gate.
 *
 * Until this existed the gates were placed by hand, file by file, and nothing
 * noticed a forgotten one — Win-back shipped with a nav entry and a page and no
 * switch at all. Like route-auth-manifest.test.ts this is a STATIC source scan:
 * it proves a gate is *present*, not that it is *correct*. The behaviour is
 * covered by the plugin-off tests beside the features.
 *
 * "Carries the gate" means more than naming the flag. A page must ask the
 * switch AND have a way to refuse (the PluginDisabled card, notFound() or a
 * redirect) — a page that only reads the flag to draw a badge is not gated. A
 * route must gate every handler it exports. Comments are stripped first, so a
 * gate that was commented out does not count.
 *
 * A file that is ungated ON PURPOSE goes in EXEMPT with its reason — that diff
 * is the review trigger. KNOWN_GAPS is the honest remainder: routes found
 * ungated when the manifest was introduced, whose behaviour was deliberately
 * left alone. Both lists are checked the other way too, so an entry that has
 * since been gated or deleted fails here instead of rotting.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const APP_DIR = path.join(ROOT, "src", "app");

/** Ungated by design. Key: the route; value: why it must answer regardless. */
const EXEMPT: Record<string, string> = {
  "/invoices": "redirect only — sends the old URL to /deals, which is gated",
  "/chat": "redirect only — sends the old list to the inbox; /chat/[id] is gated",
  "/automation/[id]": "redirect only — lands in /automation/[id]/build, which is gated",
  "/api/push/keys": "admin VAPID setup — has to work before the plugin can be switched on",
  "/api/push/staff/subscribe": "staff notifications are core; they only share the /api/push path",
  "/api/push/staff/test": "staff notifications are core; they only share the /api/push path",
  "/api/push/staff/unsubscribe": "staff notifications are core; they only share the /api/push path",
  "/api/push/sw.js": "the static service-worker script — serves no data",
  "/api/push/unsubscribe": "a subscriber must always be able to leave, plugin on or off",
  // Setup and preview pages. Each reads its plugin's flag only to SHOW the
  // state: they are where the plugin is configured before it is switched on,
  // so they have to open while it is off.
  "/admin/plugins/stripe": "the plugin's own setup page — opens while off so the keys can be added first",
  "/admin/plugins/superpayments": "the plugin's own setup page — opens while off so the keys can be added first",
  "/admin/plugins/leadfinder": "the plugin's own setup page — opens while off so the keys can be added first",
  "/admin/plugins/dynamic-newsletters": "the plugin's own setup page — opens while off so the link pattern can be set first",
  "/settings/chat": "live-chat setup — shows the widget snippet and the plugin's state while off",
  "/chat/playground": "live-chat preview for setup — shows the plugin's state rather than refusing",
};

/** Found ungated when this manifest was introduced (2026-11-28) and left as
 * they were: changing how a public widget answers is its own decision. */
const KNOWN_GAPS: Record<string, string> = {
  "/api/presence/contact": "the contact-profile presence dot calls it unconditionally",
  "/api/widget/message": "public chat-widget endpoint; only the embed is gated today",
  "/api/widget/poll": "public chat-widget endpoint; only the embed is gated today",
  "/api/widget/session": "public chat-widget endpoint; only the embed is gated today",
};

interface AppFile {
  /** The route it serves, e.g. "/api/deals/[id]". */
  route: string;
  kind: "page" | "api";
  source: string;
}

function appFiles(): AppFile[] {
  const out: AppFile[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (fs.statSync(full).isDirectory()) walk(full);
      else if (entry === "page.tsx" || entry === "route.ts") {
        const segments = path
          .relative(APP_DIR, path.dirname(full))
          .split(path.sep)
          // Route groups — "(marketing)" — organise files without adding a segment.
          .filter((s) => s && !(s.startsWith("(") && s.endsWith(")")));
        out.push({
          route: "/" + segments.join("/"),
          kind: entry === "page.tsx" ? "page" : "api",
          source: fs.readFileSync(full, "utf8"),
        });
      }
    }
  };
  walk(APP_DIR);
  return out;
}

/** PLUGINS is `as const`, so the optional field is not on every member's type. */
const exactOf = (p: { surfaces: object }): readonly string[] => (p.surfaces as { exactPages?: readonly string[] }).exactPages ?? [];

const under = (route: string, prefix: string) => route === prefix || route.startsWith(prefix + "/");

// isStoreOn() is the store switch's own named helper (src/lib/plugins.ts), so it counts as that gate.
const gateOf = (id: string) =>
  new RegExp(`(isPluginEnabled|guardPlugin)\\("${id}"\\)${id === "store" ? "|isStoreOn\\(\\)" : ""}`, "g");

/** Source with comments removed, so a commented-out gate is not a gate. */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

/** How a page turns a visitor away once it has learned its plugin is off. */
const REFUSAL = /<PluginDisabled\b|notFound\(\)|redirect\(/;
const HANDLER = /export (?:async )?function (?:GET|POST|PUT|PATCH|DELETE)\b|export const (?:GET|POST|PUT|PATCH|DELETE)\b/g;

/** Does this file actually refuse while its plugin is off? */
function isGated(file: AppFile, id: string): boolean {
  const src = code(file.source);
  const gates = (src.match(gateOf(id)) ?? []).length;
  if (file.kind === "page") return gates > 0 && REFUSAL.test(src);
  // Every exported handler needs its own gate — one gated GET beside an
  // ungated POST is a route that is half off.
  const handlers = (src.match(HANDLER) ?? []).length;
  return gates > 0 && gates >= handlers;
}

/** The plugin that owns a file, if any. A route handler placed under a plugin's
 * PAGE prefix (a route.ts beside its pages) belongs to that plugin too. */
function ownerOf(file: AppFile) {
  return PLUGINS.find(
    (p) =>
      (file.kind === "page" ? p.surfaces.pages : [...p.surfaces.api, ...p.surfaces.pages]).some((x) => under(file.route, x)) ||
      (file.kind === "page" && exactOf(p).includes(file.route)),
  );
}

const FILES = appFiles();
const ALLOWED = { ...EXEMPT, ...KNOWN_GAPS };

function ungated(kind: AppFile["kind"]): string[] {
  const bad: string[] = [];
  for (const file of FILES) {
    if (file.kind !== kind) continue;
    const owner = ownerOf(file);
    if (!owner || isGated(file, owner.id) || file.route in ALLOWED) continue;
    bad.push(`${file.route} (plugin "${owner.id}")`);
  }
  return bad;
}

test("every page under a plugin's pages carries that plugin's gate", () => {
  assert.deepEqual(
    ungated("page"),
    [],
    'add `if (!(await isPluginEnabled("<id>"))) return <PluginDisabled … />` to the page, or list it in EXEMPT with a reason',
  );
});

test("every route under a plugin's api carries that plugin's gate", () => {
  assert.deepEqual(
    ungated("api"),
    [],
    'add `const off = await guardPlugin("<id>"); if (off) return off;` to the route, or list it in EXEMPT with a reason',
  );
});

test("every plugin declares its surfaces as clean prefixes", () => {
  for (const p of PLUGINS) {
    for (const prefix of [...p.surfaces.pages, ...p.surfaces.api]) {
      assert.ok(prefix.startsWith("/") && !prefix.endsWith("/"), `${p.id}: "${prefix}" must start with "/" and not end with one`);
    }
    for (const prefix of p.surfaces.api) {
      assert.ok(under(prefix, "/api"), `${p.id}: api surface "${prefix}" must be under /api`);
    }
    for (const prefix of p.surfaces.pages) {
      assert.ok(!under(prefix, "/api"), `${p.id}: page surface "${prefix}" must not be under /api`);
    }
    // An exact page is a whole route, so "/" is allowed here (and only here).
    for (const exact of exactOf(p)) {
      assert.ok(exact.startsWith("/"), `${p.id}: exact page "${exact}" must start with "/"`);
      assert.ok(exact === "/" || !exact.endsWith("/"), `${p.id}: exact page "${exact}" must not end with "/"`);
      assert.ok(!under(exact, "/api"), `${p.id}: exact page "${exact}" must not be under /api`);
    }
  }
});

test("an exact page belongs to its plugin and nothing beneath it does", () => {
  const owner = (route: string) => ownerOf({ route, kind: "page", source: "" })?.id;
  assert.equal(owner("/"), "store");
  assert.equal(owner("/analytics"), "store");
  assert.equal(owner("/analytics/sales"), "deals");
  assert.equal(owner("/analytics/website"), "tracking");
});

test("every declared surface matches at least one real page or route", () => {
  // A prefix that matches nothing is a typo or a deleted feature, and a typo
  // here is silent: the scan above would simply have nothing to check.
  const dead: string[] = [];
  for (const p of PLUGINS) {
    for (const prefix of p.surfaces.pages) {
      if (!FILES.some((f) => f.kind === "page" && under(f.route, prefix))) dead.push(`${p.id}: page ${prefix}`);
    }
    for (const exact of exactOf(p)) {
      if (!FILES.some((f) => f.kind === "page" && f.route === exact)) dead.push(`${p.id}: exact page ${exact}`);
    }
    for (const prefix of p.surfaces.api) {
      if (!FILES.some((f) => f.kind === "api" && under(f.route, prefix))) dead.push(`${p.id}: api ${prefix}`);
    }
  }
  assert.deepEqual(dead, []);
});

test("no two plugins claim the same surface", () => {
  const clashes: string[] = [];
  const claims = PLUGINS.flatMap((p) => [...p.surfaces.pages, ...p.surfaces.api].map((prefix) => ({ id: p.id, prefix })));
  for (const a of claims) {
    for (const b of claims) {
      if (a.id < b.id && (under(a.prefix, b.prefix) || under(b.prefix, a.prefix))) {
        clashes.push(`${a.id} ${a.prefix} ↔ ${b.id} ${b.prefix}`);
      }
    }
  }
  // An exact page clashes only with the same exact page, or a prefix that covers it.
  const exacts = PLUGINS.flatMap((p) => exactOf(p).map((route) => ({ id: p.id, route })));
  for (const a of exacts) {
    for (const b of exacts) {
      if (a.id < b.id && a.route === b.route) clashes.push(`${a.id} ${a.route} ↔ ${b.id} ${b.route}`);
    }
    for (const b of claims) {
      if (a.id !== b.id && under(a.route, b.prefix)) clashes.push(`${a.id} ${a.route} ↔ ${b.id} ${b.prefix}`);
    }
  }
  assert.deepEqual(clashes, []);
});

test("every exemption still names an ungated file under a real plugin", () => {
  const stale: string[] = [];
  for (const route of Object.keys(ALLOWED)) {
    const file = FILES.find((f) => f.route === route);
    const owner = file ? ownerOf(file) : undefined;
    if (!file) stale.push(`${route}: no such page or route any more`);
    else if (!owner) stale.push(`${route}: not under any plugin's surfaces`);
    else if (isGated(file, owner.id)) stale.push(`${route}: now gated by "${owner.id}" — remove the entry`);
  }
  assert.deepEqual(stale, []);
  const both = Object.keys(EXEMPT).filter((r) => r in KNOWN_GAPS);
  assert.deepEqual(both, [], "a route is either exempt by design or a known gap, not both");
});

test("a sidebar item inside a plugin's pages carries its marker", () => {
  const sidebar = fs.readFileSync(path.join(ROOT, "src", "components", "app-sidebar.tsx"), "utf8");
  const items = [...sidebar.matchAll(/\{ title: "([^"]+)", href: "([^"]+)"[^}]*\}/g)];
  assert.ok(items.length >= 20, `expected to parse the sidebar's nav items, found ${items.length}`);
  const unmarked: string[] = [];
  for (const [line, title, href] of items) {
    const owner = PLUGINS.find((p) => p.surfaces.pages.some((x) => under(href, x)));
    if (owner && !line.includes(`plugin: "${owner.id}"`)) unmarked.push(`${title} (${href}) needs plugin: "${owner.id}"`);
  }
  assert.deepEqual(unmarked, []);
});

test("a ⌘K page entry inside a plugin's pages carries its marker, and the palette filters on it", () => {
  // The command palette's static page list is a second menu. It used to be
  // "generic regardless of plugin gating", which meant ⌘K went on offering
  // Win-back and Companies after they were switched off.
  const palette = fs.readFileSync(path.join(ROOT, "src", "components", "global-search.tsx"), "utf8");
  const entries = [...palette.matchAll(/\{ label: "([^"]+)", href: "([^"]+)"[^}]*\}/g)];
  assert.ok(entries.length >= 10, `expected to parse the palette's page list, found ${entries.length}`);
  const unmarked: string[] = [];
  for (const [line, label, href] of entries) {
    const owner = PLUGINS.find((p) => p.surfaces.pages.some((x) => under(href, x)));
    if (owner && !line.includes(`plugin: "${owner.id}"`)) unmarked.push(`${label} (${href}) needs plugin: "${owner.id}"`);
  }
  assert.deepEqual(unmarked, []);
  assert.match(
    code(palette),
    /PAGES\.filter\(\(p\) => \(!p\.plugin \|\| enabledPlugins\.includes\(p\.plugin\)\)/,
    "the palette must drop page entries whose plugin is not enabled",
  );
  const shell = fs.readFileSync(path.join(ROOT, "src", "components", "app-shell.tsx"), "utf8");
  assert.match(shell, /<GlobalSearch enabledPlugins=\{enabledPlugins/, "AppShell must hand the palette the enabled plugins");
});
