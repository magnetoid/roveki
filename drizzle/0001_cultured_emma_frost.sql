CREATE TABLE "omnisend_push_state" (
	"segment_id" integer NOT NULL,
	"customer_key" text NOT NULL,
	"contact_id" text,
	"pushed_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "omnisend_push_state_segment_id_customer_key_pk" PRIMARY KEY("segment_id","customer_key")
);
--> statement-breakpoint
CREATE INDEX "omnisend_push_state_customer_key_index" ON "omnisend_push_state" USING btree ("customer_key");