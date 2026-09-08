DROP INDEX "segments_slug_index";--> statement-breakpoint
DROP INDEX "lead_prospects_place_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "segments_project_id_slug_index" ON "segments" USING btree ("project_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "lead_prospects_place_uq" ON "lead_prospects" USING btree ("project_id","place_id");