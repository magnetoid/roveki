import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { installTestDb, resetTestDb, teardownTestDb } from "@/lib/test/db";

/**
 * THE BUILT-IN ASSISTANT IS GONE; WORKSPACES THAT NAMED IT MUST NOT NOTICE.
 *
 * White-label used to carry two fields for the in-app AI persona — a display
 * name and a portrait. Both were removed with the persona. But the settings
 * blob is one jsonb row that lives in production, and any workspace that ever
 * filled them in still has the keys. Nothing migrates them away (and nothing
 * should need to), so the reader must simply not surface them, and a branding
 * save over such a row must keep working.
 *
 * ITS OWN FILE: the blob is seeded before the first settings read in this
 * process, so the in-module read cache starts from the legacy row.
 */

let pg: Awaited<ReturnType<typeof installTestDb>>["pg"];
let settings: typeof import("@/lib/settings");

before(async () => {
  ({ pg } = await installTestDb());
  await resetTestDb();
  await pg.query(
    `INSERT INTO settings (key, value)
     VALUES ('credentials', '{"aiName":"Linda","kaishaAvatar":"data:image/png;base64,AAAA","brandName":"Acme"}'::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
  );
  settings = await import("@/lib/settings");
});
after(teardownTestDb);

test("branding read from a legacy row carries no assistant name or portrait", async () => {
  const branding = await settings.getBranding();
  assert.equal(branding.brandName, "Acme");
  assert.equal("aiName" in branding, false, "getBranding() still surfaces the removed assistant name");
  assert.equal("kaishaAvatar" in branding, false, "getBranding() still surfaces the removed assistant portrait");
});

test("saving branding over a legacy row works and keeps the other fields", async () => {
  await settings.setBranding({ brandTagline: "Skin, sorted" });
  const branding = await settings.getBranding();
  assert.equal(branding.brandTagline, "Skin, sorted");
  assert.equal(branding.brandName, "Acme");
});
