-- Roll the touch_updated_at trigger (0082, previously only on "messages") onto
-- EVERY public table with an updated_at column. Incremental backups watermark on
-- updated_at wherever it exists (backup/core.ts), but raw-SQL paths (merge/dedup
-- re-keys, engine claims) mutate rows without bumping it — those edits were
-- silently missing from incremental archives (audit C2).
--
-- ensure_touch_triggers() is deliberately a persistent, rerunnable function:
-- a future migration that adds a table with updated_at just ends with
-- `SELECT ensure_touch_triggers();` — and src/lib/backup/touch-triggers.test.ts
-- fails CI for any table that forgets.
CREATE OR REPLACE FUNCTION ensure_touch_triggers() RETURNS void AS $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables tb
      ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND c.column_name = 'updated_at'
      AND tb.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I',
                   t.table_name || '_touch_updated_at', t.table_name);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION touch_updated_at()',
                   t.table_name || '_touch_updated_at', t.table_name);
  END LOOP;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
SELECT ensure_touch_triggers();
