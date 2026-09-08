CREATE TABLE "gdpr_erasures" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"customer_key" text NOT NULL,
	"erased_by_user_id" integer,
	"row_counts" jsonb DEFAULT '{}'::jsonb,
	"erased_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "gdpr_erasures" ADD CONSTRAINT "gdpr_erasures_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gdpr_erasures" ADD CONSTRAINT "gdpr_erasures_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gdpr_erasures_erased_at_idx" ON "gdpr_erasures" USING btree ("erased_at");--> statement-breakpoint
CREATE INDEX "gdpr_erasures_key_idx" ON "gdpr_erasures" USING btree ("customer_key");