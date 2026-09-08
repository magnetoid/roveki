ALTER TABLE "order_drafts" ADD COLUMN "shipping_label" text;--> statement-breakpoint
ALTER TABLE "order_drafts" ADD COLUMN "shipping_amount" numeric(14, 4);--> statement-breakpoint
ALTER TABLE "order_drafts" ADD COLUMN "shipping_address" jsonb;