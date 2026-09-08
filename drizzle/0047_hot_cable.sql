ALTER TABLE "notes" ALTER COLUMN "customer_key" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "notes" ADD COLUMN "entity_type" text;--> statement-breakpoint
ALTER TABLE "notes" ADD COLUMN "entity_id" text;--> statement-breakpoint
CREATE INDEX "notes_entity_idx" ON "notes" USING btree ("entity_type","entity_id");