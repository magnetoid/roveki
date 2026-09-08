CREATE TABLE "calls" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"customer_key" text,
	"user_id" integer,
	"direction" text DEFAULT 'out' NOT NULL,
	"operator_number" text NOT NULL,
	"client_number" text NOT NULL,
	"from_number" text,
	"twilio_call_sid" text,
	"status" text DEFAULT 'initiated' NOT NULL,
	"duration_sec" integer,
	"recording_sid" text,
	"recording_url" text,
	"recording_duration_sec" integer,
	"transcript_sid" text,
	"transcript" text,
	"transcript_status" text DEFAULT 'none' NOT NULL,
	"message_id" integer,
	"error" text,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calls_customer_idx" ON "calls" USING btree ("customer_key");--> statement-breakpoint
CREATE INDEX "calls_created_idx" ON "calls" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "calls_sid_uq" ON "calls" USING btree ("twilio_call_sid");--> statement-breakpoint
CREATE INDEX "calls_transcript_status_idx" ON "calls" USING btree ("transcript_status");