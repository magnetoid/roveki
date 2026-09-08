ALTER TABLE "campaign_sends" ADD COLUMN "variant" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "ab_test" jsonb;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "audience_kind" text DEFAULT 'segment' NOT NULL;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "source_campaign_id" integer;