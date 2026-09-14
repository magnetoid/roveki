CREATE TABLE "medusa_id_map" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"local_id" serial PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "medusa_sync_state" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"entity" text PRIMARY KEY NOT NULL,
	"last_synced_at" timestamp with time zone,
	"last_cursor" text,
	"last_count" integer,
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "medusa_id_map" ADD CONSTRAINT "medusa_id_map_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medusa_id_map" ADD CONSTRAINT "medusa_id_map_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medusa_sync_state" ADD CONSTRAINT "medusa_sync_state_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medusa_sync_state" ADD CONSTRAINT "medusa_sync_state_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "medusa_id_map_kind_external_id_index" ON "medusa_id_map" USING btree ("kind","external_id");--> statement-breakpoint
CREATE INDEX "medusa_id_map_kind_index" ON "medusa_id_map" USING btree ("kind");
--> statement-breakpoint
-- medusa_sync_state carries updated_at, so it needs the touch trigger that
-- makes its edits visible to incremental backups (migration 0084).
SELECT ensure_touch_triggers();
