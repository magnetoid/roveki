ALTER TABLE "automation_enrollments" ADD COLUMN "exit_reason" text;--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN "goal" jsonb;--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN "exited_count" integer DEFAULT 0 NOT NULL;