CREATE TABLE "customer_contact" (
	"customer_key" text PRIMARY KEY NOT NULL,
	"name" text,
	"phone" text,
	"company" text,
	"address1" text,
	"address2" text,
	"city" text,
	"state" text,
	"postcode" text,
	"country" text,
	"source_date" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now()
);
