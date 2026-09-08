ALTER TABLE "backup_runs" ADD COLUMN "checksum" text;--> statement-breakpoint
ALTER TABLE "backup_runs" ADD COLUMN "table_errors" jsonb;