CREATE TABLE "customer_enrichment" (
	"customer_key" text PRIMARY KEY NOT NULL,
	"validated_name" text,
	"website" text,
	"company_type" text,
	"note" text,
	"model" text,
	"enriched_by" integer,
	"enriched_at" timestamp with time zone DEFAULT now()
);
