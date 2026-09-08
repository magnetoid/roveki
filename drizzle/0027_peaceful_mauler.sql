CREATE TABLE "omnisend_campaigns" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text,
	"type" text,
	"status" text,
	"send_date" timestamp with time zone,
	"sent" integer,
	"opened" integer,
	"clicked" integer,
	"revenue" numeric(14, 4),
	"synced_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "omnisend_campaigns_send_date_idx" ON "omnisend_campaigns" USING btree ("send_date");--> statement-breakpoint
CREATE INDEX "omnisend_campaigns_status_idx" ON "omnisend_campaigns" USING btree ("status");