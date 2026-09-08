ALTER TABLE "message_templates" ADD COLUMN "format" text DEFAULT 'plain' NOT NULL;--> statement-breakpoint
ALTER TABLE "message_templates" ADD COLUMN "design_doc" jsonb;