CREATE TABLE "lead_searches" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"query" text NOT NULL,
	"query_key" text NOT NULL,
	"min_rating" numeric(2, 1),
	"results" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"result_count" integer DEFAULT 0 NOT NULL,
	"next_page_token" text,
	"last_run_at" timestamp with time zone DEFAULT now(),
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "lead_searches" ADD CONSTRAINT "lead_searches_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead_searches" ADD CONSTRAINT "lead_searches_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lead_searches_query_uq" ON "lead_searches" USING btree ("project_id","query_key");--> statement-breakpoint
CREATE INDEX "lead_searches_last_run_idx" ON "lead_searches" USING btree ("last_run_at");