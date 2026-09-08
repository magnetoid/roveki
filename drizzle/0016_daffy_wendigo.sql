CREATE TABLE "popups" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"trigger" text DEFAULT 'time' NOT NULL,
	"trigger_value" numeric(14, 2),
	"title" text NOT NULL,
	"body" text,
	"cta_text" text,
	"cta_url" text,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "tracking_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"visitor_id" text,
	"customer_key" text,
	"type" text NOT NULL,
	"url" text,
	"path" text,
	"product_id" integer,
	"value" numeric(14, 4),
	"name" text,
	"referrer" text,
	"meta" jsonb,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "tracking_events_visitor_idx" ON "tracking_events" USING btree ("visitor_id");--> statement-breakpoint
CREATE INDEX "tracking_events_customer_idx" ON "tracking_events" USING btree ("customer_key");--> statement-breakpoint
CREATE INDEX "tracking_events_created_idx" ON "tracking_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "tracking_events_type_idx" ON "tracking_events" USING btree ("type");