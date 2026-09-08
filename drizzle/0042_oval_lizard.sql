ALTER TABLE "customer_metrics" ADD COLUMN "predicted_clv" numeric(14, 4);--> statement-breakpoint
ALTER TABLE "customer_metrics" ADD COLUMN "churn_risk" integer;