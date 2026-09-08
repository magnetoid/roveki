CREATE TABLE "customer_samples" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_key" text NOT NULL,
	"product" text NOT NULL,
	"sent_at" timestamp with time zone,
	"sent_by" integer,
	"converted" boolean DEFAULT false NOT NULL,
	"converted_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "customer_training" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_key" text NOT NULL,
	"course" text NOT NULL,
	"completed_at" timestamp with time zone,
	"allowed_products" text,
	"note" text,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "customer_profile" ADD COLUMN "agreed_pricing" text;--> statement-breakpoint
CREATE INDEX "customer_samples_customer_idx" ON "customer_samples" USING btree ("customer_key");--> statement-breakpoint
CREATE INDEX "customer_training_customer_idx" ON "customer_training" USING btree ("customer_key");