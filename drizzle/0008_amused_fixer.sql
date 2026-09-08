CREATE TABLE "product_cost" (
	"product_id" integer PRIMARY KEY NOT NULL,
	"cost" numeric(14, 4),
	"updated_by" integer,
	"updated_at" timestamp with time zone DEFAULT now()
);
