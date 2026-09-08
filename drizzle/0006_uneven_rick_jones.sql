CREATE TABLE "customer_ai_summary" (
	"customer_key" text PRIMARY KEY NOT NULL,
	"summary" text,
	"next_action" text,
	"model" text,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now()
);
