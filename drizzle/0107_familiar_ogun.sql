CREATE INDEX IF NOT EXISTS "audit_log_entity_idx" ON "audit_log" USING btree ("entity","entity_id");--> statement-breakpoint
-- IF NOT EXISTS, not a bare CREATE: 0106 already created this index (it was added
-- to the schema after that migration was generated, so it is only now appearing
-- in the snapshot). On production the index is already there and a bare CREATE
-- would abort the migration — and a failed migration fails the deploy.
CREATE INDEX IF NOT EXISTS "tasks_source_status_idx" ON "tasks" USING btree ("source","status");
