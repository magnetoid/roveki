CREATE TABLE "deals" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_key" text,
	"title" text NOT NULL,
	"stage" text DEFAULT 'lead' NOT NULL,
	"value" numeric(14, 4),
	"products_interest" text,
	"competitor" text,
	"expected_close_at" timestamp with time zone,
	"reason_lost" text,
	"owner_id" integer,
	"created_by" integer NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "deals_stage_idx" ON "deals" USING btree ("stage");--> statement-breakpoint
CREATE INDEX "deals_customer_idx" ON "deals" USING btree ("customer_key");--> statement-breakpoint
CREATE INDEX "deals_owner_idx" ON "deals" USING btree ("owner_id");