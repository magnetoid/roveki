CREATE TABLE "omnisend_contacts" (
	"customer_key" text PRIMARY KEY NOT NULL,
	"contact_id" text,
	"status" text,
	"email_status" text,
	"consent_at" timestamp with time zone,
	"tags" jsonb,
	"segments_count" integer,
	"omnisend_created_at" timestamp with time zone,
	"synced_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "omnisend_contacts_status_idx" ON "omnisend_contacts" USING btree ("status");