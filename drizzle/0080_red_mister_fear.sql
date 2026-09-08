ALTER TABLE "automations" ADD COLUMN "exit_rule" jsonb;--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN "cap_exempt" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "auto_action_cap_idx" ON "automation_actions" USING btree ("customer_key","sent_at");