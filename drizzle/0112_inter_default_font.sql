-- Inter becomes the app's font (docs/superpowers/specs/2026-11-29-shadcn-ui-standard-design.md).
-- The preferences route writes the merged defaults back on every save, so a stored
-- "lato" is usually the old default rather than a choice. Move it to Inter once; a
-- person who wants Lato picks it again in Settings → Account → Appearance.
UPDATE "users"
SET "preferences" = jsonb_set("preferences", '{fontChoice}', '"inter"')
WHERE "preferences"->>'fontChoice' = 'lato';
