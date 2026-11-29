CREATE TABLE "agent_activity" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"tool" text NOT NULL,
	"risk" text NOT NULL,
	"outcome" text NOT NULL,
	"summary" text NOT NULL,
	"args" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"entity" text,
	"entity_id" text,
	"customer_key" text,
	"proposal_id" integer,
	"duration_ms" integer,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "agent_proposals" (
	"id" serial PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tool" text NOT NULL,
	"title" text NOT NULL,
	"payload" jsonb NOT NULL,
	"reason" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" integer,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"result" jsonb,
	"error" text,
	"entity" text,
	"entity_id" text,
	"customer_key" text,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"routine" text NOT NULL,
	"trigger" text NOT NULL,
	"triggered_by" integer,
	"status" text NOT NULL,
	"janus_run_id" text,
	"error" text
);
--> statement-breakpoint
CREATE INDEX "agent_activity_at_idx" ON "agent_activity" USING btree ("at");--> statement-breakpoint
CREATE INDEX "agent_activity_customer_idx" ON "agent_activity" USING btree ("customer_key");--> statement-breakpoint
CREATE INDEX "agent_proposals_status_idx" ON "agent_proposals" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "agent_proposals_customer_idx" ON "agent_proposals" USING btree ("customer_key");--> statement-breakpoint
CREATE INDEX "agent_runs_routine_idx" ON "agent_runs" USING btree ("routine","started_at");