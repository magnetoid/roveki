import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * FIGTREE IS THE APP'S FONT — FOR EVERYONE, NOT JUST NEW ACCOUNTS.
 *
 * The owner chose look C, "Clinic" (Figtree, emphasis one step heavier than
 * stock shadcn). Moving the default is not enough on its own: the preferences
 * route writes the merged defaults back on every save, so anyone who ever
 * changed ANY preference has `fontChoice: "lato"` stored, indistinguishable
 * from a deliberate choice, and would never see the new look. One migration
 * rewrites a stored "lato" to "figtree"; a person who really wants Lato picks
 * it again in Appearance.
 *
 * Lato only ships 400/700, so a Lato chooser keeps today's weights: medium and
 * semibold resolve to 700 under [data-font="lato"]. Figtree carries C's
 * heavier emphasis the same way: medium 600, semibold 700.
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function migrationSql(): string {
  const dir = path.join(ROOT, "drizzle");
  const file = fs.readdirSync(dir).find((f) => /^\d{4}_figtree_default_font\.sql$/.test(f));
  assert.ok(file, "no drizzle/NNNN_figtree_default_font.sql migration");
  return fs.readFileSync(path.join(dir, file), "utf8");
}

let db: Awaited<ReturnType<typeof import("@/db").getDb>>;
let users: typeof import("@/db/schema").users;

before(async () => {
  await installTestDb();
  db = await (await import("@/db")).getDb();
  users = (await import("@/db/schema")).users;
});
after(teardownTestDb);
beforeEach(resetTestDb);

test("a person who never chose a font gets Figtree", async () => {
  const { DEFAULT_PREFERENCES } = await import("./preferences-constants");
  assert.equal(DEFAULT_PREFERENCES.fontChoice, "figtree");
  const layout = fs.readFileSync(path.join(ROOT, "src", "app", "layout.tsx"), "utf8");
  assert.match(layout, /fontChoice \?\? "figtree"/, "a signed-out page is in Figtree too");
  const route = fs.readFileSync(path.join(ROOT, "src", "app", "api", "settings", "preferences", "route.ts"), "utf8");
  assert.match(route, /next\.fontChoice = inSet\(FONTS, b\.fontChoice\) \? b\.fontChoice : "figtree"/, "an unknown font falls back to Figtree");
  const appearance = fs.readFileSync(path.join(ROOT, "src", "components", "settings", "appearance-settings.tsx"), "utf8");
  assert.doesNotMatch(appearance, /"inter"/, "the appearance screen no longer treats Inter as the default");
});

test("a workspace's brand colour reaches the focus ring as well as the buttons", () => {
  // Look C's ring is teal. A workspace that sets its own brand colour would
  // otherwise get teal focus rings around buttons in its own colour.
  const layout = fs.readFileSync(path.join(ROOT, "src", "app", "layout.tsx"), "utf8");
  const override = layout.match(/__html: `:root,\.dark\{([^`]*)\}`/)?.[1] ?? "";
  for (const token of ["--primary", "--ring", "--sidebar-primary", "--sidebar-ring"]) {
    assert.match(override, new RegExp(`${token}:\\$\\{branding\\.brandColor\\}`), `${token} follows the brand colour`);
  }
});

test("the migration moves a stored Lato to Figtree and leaves every other choice alone", async () => {
  const row = (email: string, preferences: Record<string, unknown> | null) => ({
    email,
    emailNormalized: email,
    passwordHash: "x:y",
    preferences,
  });
  await db.insert(users).values([
    row("lato@example.com", { fontChoice: "lato", density: "compact" }),
    row("poppins@example.com", { fontChoice: "poppins" }),
    row("inter@example.com", { fontChoice: "inter" }),
    row("none@example.com", { density: "comfortable" }),
    row("null@example.com", null),
  ]);

  for (const statement of migrationSql().split("--> statement-breakpoint")) {
    if (statement.trim()) await db.execute(sql.raw(statement));
  }

  const prefs = async (email: string) =>
    (await db.select({ p: users.preferences }).from(users).where(eq(users.email, email)))[0]?.p as
      | Record<string, unknown>
      | null;
  assert.deepEqual(await prefs("lato@example.com"), { fontChoice: "figtree", density: "compact" });
  assert.deepEqual(await prefs("poppins@example.com"), { fontChoice: "poppins" });
  assert.deepEqual(await prefs("inter@example.com"), { fontChoice: "inter" });
  assert.deepEqual(await prefs("none@example.com"), { density: "comfortable" });
  assert.equal(await prefs("null@example.com"), null);
});

test("a Lato chooser gets Lato, at the weights it has", () => {
  const css = fs.readFileSync(path.join(ROOT, "src", "app", "globals.css"), "utf8");
  const rule = css.match(/html\[data-font="lato"\]\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(rule, /--font-sans:\s*var\(--font-lato\)/);
  assert.match(rule, /--font-weight-medium:\s*700/);
  assert.match(rule, /--font-weight-semibold:\s*700/);
});

test("Figtree is the base font and carries C's heavier emphasis", () => {
  const css = fs.readFileSync(path.join(ROOT, "src", "app", "globals.css"), "utf8");
  const layout = fs.readFileSync(path.join(ROOT, "src", "app", "layout.tsx"), "utf8");
  assert.match(layout, /Figtree\(\{\s*variable:\s*"--font-sans"/, "next/font sets Figtree as --font-sans");
  const rule = css.match(/html\[data-font="figtree"\]\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(rule, /--font-weight-medium:\s*600/);
  assert.match(rule, /--font-weight-semibold:\s*700/);
  // Figtree IS the base --font-sans, so its rule must not point --font-sans at
  // itself: that cycle renders the app in a serif (no-self-referencing-css-var).
  assert.doesNotMatch(rule, /--font-sans/);
});

test("an Inter chooser gets Inter at its own weights", () => {
  const css = fs.readFileSync(path.join(ROOT, "src", "app", "globals.css"), "utf8");
  const rule = css.match(/html\[data-font="inter"\]\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(rule, /--font-sans:\s*var\(--font-inter\)/);
  assert.doesNotMatch(rule, /--font-weight/);
});
