CREATE TABLE "customer_profile" (
	"customer_key" text PRIMARY KEY NOT NULL,
	"customer_type" text,
	"whatsapp" text,
	"account_status_override" text,
	"updated_by" integer,
	"updated_at" timestamp with time zone DEFAULT now()
);
