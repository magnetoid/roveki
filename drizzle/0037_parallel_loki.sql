ALTER TABLE "calls" ADD COLUMN "ai_status" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "ai_summary" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "ai_sentiment" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "ai_action_items" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "ai_follow_up" jsonb;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "ai_model" text;--> statement-breakpoint
ALTER TABLE "calls" ADD COLUMN "ai_at" timestamp with time zone;