import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * WITH THE DEALS PLUGIN OFF, NOTHING SHOWS DEAL DATA — including the calendar.
 *
 * /pipeline renders PluginDisabled when Deals is switched off in Super Admin,
 * but the calendar's "expected close" leg never consulted the switch, so deal
 * titles kept appearing after the feature had been turned off.
 *
 * ITS OWN FILE ON PURPOSE. The settings blob is cached in-module for 60 seconds
 * with no test escape hatch, so any earlier call in the same file warms that
 * cache with the default (plugin ON) and this assertion would silently test
 * nothing. `node --test` gives each file its own process, so the cache is cold
 * here and the seeded value is the first thing read. A test that depends on
 * being first in its process should not share one.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let calendar: typeof import("@/lib/calendar/calendar");

before(async () => {
  ({ pg } = await installTestDb());
  await resetTestDb();
  calendar = await import("@/lib/calendar/calendar");
});
after(teardownTestDb);

test("the calendar shows no deals once the plugin is switched off", async () => {
  await pg.query(
    `INSERT INTO users (id, email, email_normalized, password_hash, name, role, active)
     VALUES (1, 'a@x.com', 'a@x.com', 'x', 'Admin', 'admin', true)`,
  );
  await pg.query(
    `INSERT INTO deals (id, title, stage, owner_id, created_by, expected_close_at)
     VALUES (1, 'Harley St Clinic — 200u restock', 'proposal', 1, 1, '2026-08-14T12:00:00Z')`,
  );
  // Seeded BEFORE the first settings read in this process.
  await pg.query(
    `INSERT INTO settings (key, value) VALUES ('credentials', '{"plugins":{"deals":false}}'::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
  );

  const events = await calendar.getCalendarEvents({
    from: new Date("2026-08-01T00:00:00Z"),
    to: new Date("2026-09-01T00:00:00Z"),
    viewer: { userId: 1, isAdmin: true, role: "admin" },
  });
  assert.deepEqual(
    events.filter((e) => e.kind === "deal"),
    [],
    "even an admin sees nothing from a disabled plugin",
  );
});
