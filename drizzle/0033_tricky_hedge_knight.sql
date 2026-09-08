CREATE TABLE "lead_prospects" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"place_id" text NOT NULL,
	"name" text NOT NULL,
	"address" text,
	"phone" text,
	"website" text,
	"domain" text,
	"category" text,
	"rating" numeric(2, 1),
	"rating_count" integer,
	"maps_url" text,
	"business_status" text,
	"search_query" text,
	"status" text DEFAULT 'new' NOT NULL,
	"emails" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enrichment" jsonb,
	"enriched_at" timestamp with time zone,
	"customer_key" text,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "lead_prospects" ADD CONSTRAINT "lead_prospects_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_prospects" ADD CONSTRAINT "lead_prospects_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lead_prospects_place_uq" ON "lead_prospects" USING btree ("place_id");--> statement-breakpoint
CREATE INDEX "lead_prospects_status_idx" ON "lead_prospects" USING btree ("status");--> statement-breakpoint
CREATE INDEX "lead_prospects_customer_idx" ON "lead_prospects" USING btree ("customer_key");