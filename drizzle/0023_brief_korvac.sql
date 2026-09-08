CREATE TABLE "automation_actions" (
	"id" serial PRIMARY KEY NOT NULL,
	"automation_id" integer NOT NULL,
	"enrollment_id" integer NOT NULL,
	"customer_key" text NOT NULL,
	"step_index" integer NOT NULL,
	"kind" text NOT NULL,
	"channel" text,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending_approval' NOT NULL,
	"scheduled_for" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"message_id" integer,
	"task_id" integer,
	"approved_by" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "automation_enrollments" (
	"id" serial PRIMARY KEY NOT NULL,
	"automation_id" integer NOT NULL,
	"customer_key" text NOT NULL,
	"status" text DEFAULT 'enrolled' NOT NULL,
	"current_step_index" integer DEFAULT 0 NOT NULL,
	"wake_at" timestamp with time zone,
	"blocked_action_id" integer,
	"enrolled_at" timestamp with time zone DEFAULT now(),
	"completed_at" timestamp with time zone,
	"last_error" text,
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "automations" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"enabled" boolean DEFAULT false NOT NULL,
	"auto_send" boolean DEFAULT false NOT NULL,
	"trigger" jsonb NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enrolled_count" integer DEFAULT 0 NOT NULL,
	"completed_count" integer DEFAULT 0 NOT NULL,
	"pending_count" integer DEFAULT 0 NOT NULL,
	"last_run_at" timestamp with time zone,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX "auto_action_dedupe" ON "automation_actions" USING btree ("enrollment_id","step_index");--> statement-breakpoint
CREATE INDEX "auto_action_queue_idx" ON "automation_actions" USING btree ("status","automation_id");--> statement-breakpoint
CREATE INDEX "auto_action_enroll_idx" ON "automation_actions" USING btree ("enrollment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "auto_enroll_unique" ON "automation_enrollments" USING btree ("automation_id","customer_key");--> statement-breakpoint
CREATE INDEX "auto_enroll_due_idx" ON "automation_enrollments" USING btree ("status","wake_at");--> statement-breakpoint
CREATE INDEX "auto_enroll_customer_idx" ON "automation_enrollments" USING btree ("customer_key");--> statement-breakpoint
CREATE INDEX "automations_enabled_idx" ON "automations" USING btree ("enabled");