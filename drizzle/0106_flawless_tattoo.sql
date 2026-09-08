ALTER TABLE "tasks" ADD COLUMN "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "score" numeric(14, 4);--> statement-breakpoint
--
-- Backfill the origin of every task that already exists. Without this the new
-- column defaults every row to 'manual', which is the dangerous direction: the
-- worklist reconciler only ever cancels rows it owns, so a misfiled generated
-- task would sit in the backlog forever, and a misfiled HUMAN task could be
-- cancelled by a job that never created it.
--
-- Most specific first. google_task_id is a unique, non-null mirror id and is the
-- only one of these that is structural rather than a text fingerprint, so it
-- wins; the two body prefixes are written by exactly one call site each
-- (crm/auto-tasks.ts and automation/engine.ts). Anything else is a person.
--
UPDATE "tasks" SET "source" = 'google' WHERE "google_task_id" IS NOT NULL;--> statement-breakpoint
UPDATE "tasks" SET "source" = 'auto'
  WHERE "google_task_id" IS NULL AND "body" LIKE 'Auto-created:%';--> statement-breakpoint
UPDATE "tasks" SET "source" = 'automation'
  WHERE "google_task_id" IS NULL AND "body" LIKE 'Created by automation.%';--> statement-breakpoint
--
-- The worklist reconciler reads open tasks by source on every run, and the
-- dashboard orders the generated ones by score.
--
CREATE INDEX IF NOT EXISTS "tasks_source_status_idx" ON "tasks" ("source", "status");
