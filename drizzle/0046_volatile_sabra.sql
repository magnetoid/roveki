DROP INDEX "calendar_events_gevent_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_events_gevent_owner_uq" ON "calendar_events" USING btree ("google_event_id","owner_id");