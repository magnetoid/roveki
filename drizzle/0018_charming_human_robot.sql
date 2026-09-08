ALTER TABLE "omnisend_contacts" ADD COLUMN "segment_ids" jsonb;--> statement-breakpoint
ALTER TABLE "omnisend_contacts" ADD COLUMN "omnisend_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "omnisend_contacts" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "omnisend_contacts" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "omnisend_contacts" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "omnisend_contacts" ADD COLUMN "postal_code" text;--> statement-breakpoint
ALTER TABLE "omnisend_contacts" ADD COLUMN "custom_properties" jsonb;