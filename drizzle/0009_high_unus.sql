ALTER TABLE "woo_orders" ADD COLUMN "shipping_total" numeric(14, 4);--> statement-breakpoint
ALTER TABLE "woo_orders" ADD COLUMN "shipping_method" text;--> statement-breakpoint
ALTER TABLE "woo_orders" ADD COLUMN "payment_method" text;--> statement-breakpoint
ALTER TABLE "woo_orders" ADD COLUMN "coupon_codes" jsonb;--> statement-breakpoint
ALTER TABLE "woo_orders" ADD COLUMN "refunded_total" numeric(14, 4);--> statement-breakpoint
ALTER TABLE "woo_orders" ADD COLUMN "refunded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "woo_orders" ADD COLUMN "created_via" text;--> statement-breakpoint
ALTER TABLE "woo_orders" ADD COLUMN "shipping" jsonb;