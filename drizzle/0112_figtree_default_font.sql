-- Figtree becomes the app's font: look C, "Clinic" (docs/superpowers/specs/2026-11-29-shadcn-ui-standard-design.md §1a).
-- The preferences route writes the merged defaults back on every save, so a stored
-- "lato" is usually the old default rather than a choice. Move it to Figtree once; a
-- person who wants Lato picks it again in Settings → Account → Appearance.
UPDATE "users"
SET "preferences" = jsonb_set("preferences", '{fontChoice}', '"figtree"')
WHERE "preferences"->>'fontChoice' = 'lato';
