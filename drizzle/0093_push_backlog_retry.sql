ALTER TABLE "woo_push_backlog" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "woo_push_backlog" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "woo_push_backlog" ADD COLUMN "next_retry_at" timestamp with time zone;