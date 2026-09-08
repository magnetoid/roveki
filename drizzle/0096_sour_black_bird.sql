CREATE TABLE "store_events" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"delivery_id" text,
	"event" text NOT NULL,
	"entity_id" integer NOT NULL,
	"customer_key" text,
	"occurred_at" timestamp with time zone DEFAULT now(),
	"meta" jsonb
);
--> statement-breakpoint
ALTER TABLE "store_events" ADD CONSTRAINT "store_events_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "store_events" ADD CONSTRAINT "store_events_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "store_events_customer_key_occurred_at_index" ON "store_events" USING btree ("customer_key","occurred_at");--> statement-breakpoint
CREATE INDEX "store_events_event_occurred_at_index" ON "store_events" USING btree ("event","occurred_at");--> statement-breakpoint
CREATE INDEX "store_events_occurred_at_index" ON "store_events" USING btree ("occurred_at");--> statement-breakpoint
CREATE UNIQUE INDEX "store_events_delivery_id_index" ON "store_events" USING btree ("delivery_id");