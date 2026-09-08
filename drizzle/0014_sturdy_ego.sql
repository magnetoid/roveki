CREATE TABLE "chat_sessions" (
	"id" serial PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"customer_key" text,
	"visitor_name" text,
	"visitor_email" text,
	"page_url" text,
	"status" text DEFAULT 'open' NOT NULL,
	"assigned_user_id" integer,
	"last_message_at" timestamp with time zone DEFAULT now(),
	"created_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "chat_sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "customer_key" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "session_id" integer;--> statement-breakpoint
CREATE INDEX "chat_sessions_status_idx" ON "chat_sessions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "chat_sessions_customer_idx" ON "chat_sessions" USING btree ("customer_key");--> statement-breakpoint
CREATE INDEX "messages_session_idx" ON "messages" USING btree ("session_id");