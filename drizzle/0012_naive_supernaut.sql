CREATE TABLE "messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_key" text NOT NULL,
	"channel" text NOT NULL,
	"direction" text DEFAULT 'out' NOT NULL,
	"to_addr" text,
	"from_addr" text,
	"subject" text,
	"body" text NOT NULL,
	"status" text DEFAULT 'sent' NOT NULL,
	"external_id" text,
	"error" text,
	"user_id" integer,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "messages_customer_idx" ON "messages" USING btree ("customer_key");--> statement-breakpoint
CREATE INDEX "messages_created_idx" ON "messages" USING btree ("created_at");