CREATE TABLE "documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_key" text NOT NULL,
	"filename" text NOT NULL,
	"url" text NOT NULL,
	"pathname" text,
	"size" integer,
	"content_type" text,
	"uploaded_by" integer,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "documents_customer_idx" ON "documents" USING btree ("customer_key");