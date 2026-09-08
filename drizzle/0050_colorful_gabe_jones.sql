ALTER TABLE "users" ADD COLUMN "mcp_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "users_mcp_key_uq" ON "users" USING btree ("mcp_key");