ALTER TABLE "notifications" ADD COLUMN "customer_key" text;--> statement-breakpoint
CREATE INDEX "notifications_customer_idx" ON "notifications" USING btree ("customer_key");