ALTER TABLE "messages" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now();--> statement-breakpoint
CREATE INDEX "messages_updated_idx" ON "messages" USING btree ("updated_at");--> statement-breakpoint
-- Advance messages.updated_at on EVERY update (any code path), so incremental
-- backups can watermark on it instead of re-dumping the whole table each run.
-- Drizzle does not model triggers, so this is hand-written and lives only here.
CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER messages_touch_updated_at BEFORE UPDATE ON "messages"
FOR EACH ROW EXECUTE FUNCTION touch_updated_at();