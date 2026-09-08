CREATE TABLE "prediction_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_key" text NOT NULL,
	"kind" text NOT NULL,
	"anchor" text NOT NULL,
	"anchor_at" timestamp with time zone,
	"made_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"predicted_date" timestamp with time zone,
	"predicted_num" numeric(14, 4),
	"basis" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"resolved_at" timestamp with time zone,
	"outcome" text,
	"actual_date" timestamp with time zone,
	"actual_num" numeric(14, 4),
	"error" numeric(14, 4)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "prediction_log_anchor_uq" ON "prediction_log" USING btree ("customer_key","kind","anchor");--> statement-breakpoint
CREATE INDEX "prediction_log_due_idx" ON "prediction_log" USING btree ("kind","due_at");--> statement-breakpoint
CREATE INDEX "prediction_log_resolved_idx" ON "prediction_log" USING btree ("kind","resolved_at");--> statement-breakpoint
CREATE INDEX "prediction_log_customer_idx" ON "prediction_log" USING btree ("customer_key");