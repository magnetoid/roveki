CREATE TABLE "company_canonical" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"normalized" text NOT NULL,
	"canonical" text NOT NULL,
	"created_by" integer,
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "company_canonical" ADD CONSTRAINT "company_canonical_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_canonical" ADD CONSTRAINT "company_canonical_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "company_canonical_unique" ON "company_canonical" USING btree ("project_id","normalized");