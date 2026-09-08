ALTER TABLE "error_logs" ADD COLUMN "request_id" text;--> statement-breakpoint
ALTER TABLE "error_logs" ADD COLUMN "breadcrumbs" jsonb;--> statement-breakpoint
ALTER TABLE "error_logs" ADD COLUMN "first_release" text;--> statement-breakpoint
ALTER TABLE "error_logs" ADD COLUMN "last_release" text;