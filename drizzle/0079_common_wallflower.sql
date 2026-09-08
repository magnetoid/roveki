CREATE TABLE "automation_step_designs" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"automation_id" integer NOT NULL,
	"node_id" text NOT NULL,
	"design_doc" jsonb,
	"updated_by" integer,
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "automation_step_designs" ADD CONSTRAINT "automation_step_designs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "automation_step_designs" ADD CONSTRAINT "automation_step_designs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "auto_step_design_unique" ON "automation_step_designs" USING btree ("automation_id","node_id");