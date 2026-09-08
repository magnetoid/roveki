CREATE TABLE "landing_pages" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"html" text DEFAULT '' NOT NULL,
	"css" text DEFAULT '' NOT NULL,
	"doc" jsonb,
	"seo" jsonb,
	"form" jsonb,
	"view_count" integer DEFAULT 0 NOT NULL,
	"submission_count" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "landing_submissions" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"page_id" integer NOT NULL,
	"customer_key" text,
	"email" text NOT NULL,
	"name" text,
	"phone" text,
	"company" text,
	"message" text,
	"extras" jsonb,
	"consent_given" boolean DEFAULT false NOT NULL,
	"consent_text" text,
	"source_url" text,
	"utm" jsonb,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "landing_pages" ADD CONSTRAINT "landing_pages_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "landing_pages" ADD CONSTRAINT "landing_pages_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "landing_submissions" ADD CONSTRAINT "landing_submissions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "landing_submissions" ADD CONSTRAINT "landing_submissions_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "landing_pages_slug_uq" ON "landing_pages" USING btree ("project_id","slug");--> statement-breakpoint
CREATE INDEX "landing_pages_status_idx" ON "landing_pages" USING btree ("status");--> statement-breakpoint
CREATE INDEX "landing_submissions_page_idx" ON "landing_submissions" USING btree ("page_id");--> statement-breakpoint
CREATE INDEX "landing_submissions_customer_idx" ON "landing_submissions" USING btree ("customer_key");