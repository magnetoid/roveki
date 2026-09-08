-- Dedupe first: the TOCTOU in storeInbound may already have produced duplicate
-- inbound rows for the same provider message id — keep the oldest (lowest id)
-- per (external_id, mailbox) group so the unique index below can be created.
DELETE FROM "messages" a
 USING "messages" b
 WHERE a."direction" = 'in' AND b."direction" = 'in'
   AND a."external_id" IS NOT NULL
   AND a."external_id" = b."external_id"
   AND coalesce(a."mailbox_id", -1) = coalesce(b."mailbox_id", -1)
   AND a."id" > b."id";--> statement-breakpoint
CREATE UNIQUE INDEX "messages_inbound_external_uq" ON "messages" USING btree ("external_id",coalesce("mailbox_id", -1)) WHERE "messages"."direction" = 'in' and "messages"."external_id" is not null;
