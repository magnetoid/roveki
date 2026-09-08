ALTER TABLE "google_calendar_accounts" ADD COLUMN "scopes" text;--> statement-breakpoint
ALTER TABLE "google_calendar_accounts" ADD COLUMN "tasks_sync" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "google_calendar_accounts" ADD COLUMN "task_list_id" text;--> statement-breakpoint
ALTER TABLE "google_calendar_accounts" ADD COLUMN "tasks_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "google_calendar_accounts" ADD COLUMN "tasks_sync_error" text;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "google_task_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_google_idx" ON "tasks" USING btree ("google_task_id");