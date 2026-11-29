import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { eq, sql } from "drizzle-orm";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * INTER IS THE APP'S FONT — FOR EVERYONE, NOT JUST NEW ACCOUNTS.
 *
 * The owner chose the shadcn "Standard" look (Inter, medium/semibold weights).
 * Moving the default is not enough on its own: the preferences route writes the
 * merged defaults back on every save, so anyone who ever changed ANY preference
 * has `fontChoice: "lato"` stored, indistinguishable from a deliberate choice,
 * and would never see the new look. One migration rewrites a stored "lato" to
 * "inter"; a person who really wants Lato picks it again in Appearance.
 *
 * Lato only ships 400/700, so a Lato chooser keeps today's weights: medium and
 * semibold resolve to 700 under [data-font="lato"].
 */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function migrationSql(): string {
  const dir = path.join(ROOT, "drizzle");
  const file = fs.readdirSync(dir).find((f) => /^\d{4}_inter_default_font\.sql$/.test(f));
  assert.ok(file, "no drizzle/NNNN_inter_default_font.sql migration");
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

test("a person who never chose a font gets Inter", async () => {
  const { DEFAULT_PREFERENCES } = await import("./preferences-constants");
  assert.equal(DEFAULT_PREFERENCES.fontChoice, "inter");
});

test("the migration moves a stored Lato to Inter and leaves every other choice alone", async () => {
  const row = (email: string, preferences: Record<string, unknown> | null) => ({
    email,
    emailNormalized: email,
    passwordHash: "x:y",
    preferences,
  });
  await db.insert(users).values([
    row("lato@example.com", { fontChoice: "lato", density: "compact" }),
    row("poppins@example.com", { fontChoice: "poppins" }),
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
  assert.deepEqual(await prefs("lato@example.com"), { fontChoice: "inter", density: "compact" });
  assert.deepEqual(await prefs("poppins@example.com"), { fontChoice: "poppins" });
  assert.deepEqual(await prefs("none@example.com"), { density: "comfortable" });
  assert.equal(await prefs("null@example.com"), null);
});

test("a Lato chooser gets Lato, at the weights it has", () => {
  const css = fs.readFileSync(path.join(ROOT, "src", "app", "globals.css"), "utf8");
  const rule = css.match(/html\[data-font="lato"\]\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(rule, /--font-sans:\s*var\(--font-lato\)/);
  assert.match(rule, /--font-weight-medium:\s*700/);
  assert.match(rule, /--font-weight-semibold:\s*700/);
  // Inter IS the base --font-sans now, so choosing it needs no rule — and a
  // rule pointing --font-sans at itself would be a cycle (see
  // no-self-referencing-css-var.test.ts).
  assert.doesNotMatch(css, /html\[data-font="inter"\]/);
});
