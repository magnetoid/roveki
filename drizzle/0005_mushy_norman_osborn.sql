CREATE TABLE "customer_tags" (
	"customer_key" text NOT NULL,
	"tag" text NOT NULL,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "customer_tags_customer_key_tag_pk" PRIMARY KEY("customer_key","tag")
);
--> statement-breakpoint
CREATE INDEX "customer_tags_tag_idx" ON "customer_tags" USING btree ("tag");