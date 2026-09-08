CREATE TABLE "category_replenishment" (
	"category_id" integer PRIMARY KEY NOT NULL,
	"name" text,
	"buyers_count" integer DEFAULT 0 NOT NULL,
	"repeat_buyers_count" integer DEFAULT 0 NOT NULL,
	"units_sold" integer DEFAULT 0 NOT NULL,
	"revenue" numeric(14, 4) DEFAULT '0' NOT NULL,
	"median_cycle_days" numeric(10, 2),
	"p25_cycle_days" numeric(10, 2),
	"p75_cycle_days" numeric(10, 2),
	"intervals_count" integer DEFAULT 0 NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "cohort_retention" (
	"cohort_month" text PRIMARY KEY NOT NULL,
	"cohort_size" integer DEFAULT 0 NOT NULL,
	"revenue" numeric(14, 4) DEFAULT '0' NOT NULL,
	"repeat30" integer DEFAULT 0 NOT NULL,
	"repeat60" integer DEFAULT 0 NOT NULL,
	"repeat90" integer DEFAULT 0 NOT NULL,
	"repeat180" integer DEFAULT 0 NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "connection_status" (
	"connection" text PRIMARY KEY NOT NULL,
	"ok" boolean,
	"latency_ms" integer,
	"message" text,
	"detail" jsonb,
	"checked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "customer_metrics" (
	"customer_key" text PRIMARY KEY NOT NULL,
	"email" text,
	"first_name" text,
	"last_name" text,
	"woo_customer_id" integer,
	"orders_count" integer DEFAULT 0 NOT NULL,
	"paid_orders_count" integer DEFAULT 0 NOT NULL,
	"total_spent" numeric(14, 4) DEFAULT '0' NOT NULL,
	"aov" numeric(14, 4),
	"first_order_at" timestamp with time zone,
	"last_order_at" timestamp with time zone,
	"recency_days" integer,
	"frequency365" integer,
	"tenure_days" integer,
	"avg_interpurchase_days" numeric(10, 2),
	"median_interpurchase_days" numeric(10, 2),
	"predicted_next_order_at" timestamp with time zone,
	"days_until_due" integer,
	"reorder_status" text,
	"r_score" integer,
	"f_score" integer,
	"m_score" integer,
	"rfm_score" text,
	"rfm_segment" text,
	"lifecycle_stage" text,
	"frequency_band" text,
	"clv" numeric(14, 4),
	"cohort_month" text,
	"computed_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "customer_product_stats" (
	"customer_key" text NOT NULL,
	"product_id" integer NOT NULL,
	"product_name" text,
	"times_purchased" integer DEFAULT 0 NOT NULL,
	"total_qty" integer DEFAULT 0 NOT NULL,
	"total_spent" numeric(14, 4) DEFAULT '0' NOT NULL,
	"first_purchased_at" timestamp with time zone,
	"last_purchased_at" timestamp with time zone,
	"median_interval_days" numeric(10, 2),
	"intervals_count" integer DEFAULT 0 NOT NULL,
	"predicted_next_at" timestamp with time zone,
	"due_status" text,
	CONSTRAINT "customer_product_stats_customer_key_product_id_pk" PRIMARY KEY("customer_key","product_id")
);
--> statement-breakpoint
CREATE TABLE "omnisend_push_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"segment_id" integer,
	"segment_slug" text,
	"action" text,
	"dry_run" boolean DEFAULT false NOT NULL,
	"contacts_matched" integer DEFAULT 0 NOT NULL,
	"contacts_missing" integer DEFAULT 0 NOT NULL,
	"tags_added" integer DEFAULT 0 NOT NULL,
	"tags_removed" integer DEFAULT 0 NOT NULL,
	"properties_updated" integer DEFAULT 0 NOT NULL,
	"events_sent" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'success' NOT NULL,
	"error" text,
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "product_affinity" (
	"product_a" integer NOT NULL,
	"product_b" integer NOT NULL,
	"product_b_name" text,
	"pair_count" integer DEFAULT 0 NOT NULL,
	"support" numeric(10, 6),
	"confidence" numeric(10, 6),
	"lift" numeric(10, 4),
	"computed_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "product_affinity_product_a_product_b_pk" PRIMARY KEY("product_a","product_b")
);
--> statement-breakpoint
CREATE TABLE "product_replenishment" (
	"product_id" integer PRIMARY KEY NOT NULL,
	"name" text,
	"sku" text,
	"brand" text,
	"buyers_count" integer DEFAULT 0 NOT NULL,
	"repeat_buyers_count" integer DEFAULT 0 NOT NULL,
	"units_sold" integer DEFAULT 0 NOT NULL,
	"revenue" numeric(14, 4) DEFAULT '0' NOT NULL,
	"median_cycle_days" numeric(10, 2),
	"p25_cycle_days" numeric(10, 2),
	"p75_cycle_days" numeric(10, 2),
	"avg_cycle_days" numeric(10, 2),
	"intervals_count" integer DEFAULT 0 NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "segment_members" (
	"segment_id" integer NOT NULL,
	"customer_key" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "segment_members_segment_id_customer_key_pk" PRIMARY KEY("segment_id","customer_key")
);
--> statement-breakpoint
CREATE TABLE "segments" (
	"id" serial PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"kind" text DEFAULT 'custom' NOT NULL,
	"category" text,
	"criteria" jsonb NOT NULL,
	"is_prebuilt" boolean DEFAULT false NOT NULL,
	"omnisend_tag" text,
	"push_enabled" boolean DEFAULT false NOT NULL,
	"push_properties" boolean DEFAULT false NOT NULL,
	"push_event" text,
	"member_count" integer DEFAULT 0 NOT NULL,
	"last_evaluated_at" timestamp with time zone,
	"last_pushed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb,
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "sync_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"trigger" text,
	"started_at" timestamp with time zone DEFAULT now(),
	"finished_at" timestamp with time zone,
	"duration_ms" integer,
	"stats" jsonb,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "sync_state" (
	"entity" text PRIMARY KEY NOT NULL,
	"last_modified" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"total_synced" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "woo_categories" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text,
	"slug" text,
	"parent" integer,
	"count" integer,
	"raw" jsonb
);
--> statement-breakpoint
CREATE TABLE "woo_customers" (
	"id" integer PRIMARY KEY NOT NULL,
	"email" text,
	"email_normalized" text,
	"first_name" text,
	"last_name" text,
	"username" text,
	"is_paying_customer" boolean,
	"orders_count" integer,
	"total_spent" numeric(14, 4),
	"date_created" timestamp with time zone,
	"date_modified" timestamp with time zone,
	"raw" jsonb,
	"synced_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "woo_order_items" (
	"id" integer PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"product_id" integer,
	"variation_id" integer,
	"name" text,
	"sku" text,
	"quantity" integer,
	"subtotal" numeric(14, 4),
	"total" numeric(14, 4)
);
--> statement-breakpoint
CREATE TABLE "woo_orders" (
	"id" integer PRIMARY KEY NOT NULL,
	"number" text,
	"status" text,
	"currency" text,
	"total" numeric(14, 4),
	"total_tax" numeric(14, 4),
	"discount_total" numeric(14, 4),
	"customer_id" integer,
	"email" text,
	"email_normalized" text,
	"first_name" text,
	"last_name" text,
	"date_created" timestamp with time zone,
	"date_paid" timestamp with time zone,
	"date_completed" timestamp with time zone,
	"date_modified" timestamp with time zone,
	"items_count" integer,
	"raw" jsonb,
	"synced_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "woo_product_categories" (
	"product_id" integer NOT NULL,
	"category_id" integer NOT NULL,
	CONSTRAINT "woo_product_categories_product_id_category_id_pk" PRIMARY KEY("product_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "woo_products" (
	"id" integer PRIMARY KEY NOT NULL,
	"name" text,
	"slug" text,
	"sku" text,
	"brand" text,
	"type" text,
	"status" text,
	"price" numeric(14, 4),
	"regular_price" numeric(14, 4),
	"total_sales" integer,
	"date_created" timestamp with time zone,
	"date_modified" timestamp with time zone,
	"raw" jsonb,
	"synced_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX "customer_metrics_rfm_segment_index" ON "customer_metrics" USING btree ("rfm_segment");--> statement-breakpoint
CREATE INDEX "customer_metrics_lifecycle_stage_index" ON "customer_metrics" USING btree ("lifecycle_stage");--> statement-breakpoint
CREATE INDEX "customer_metrics_frequency_band_index" ON "customer_metrics" USING btree ("frequency_band");--> statement-breakpoint
CREATE INDEX "customer_metrics_reorder_status_index" ON "customer_metrics" USING btree ("reorder_status");--> statement-breakpoint
CREATE INDEX "customer_metrics_last_order_at_index" ON "customer_metrics" USING btree ("last_order_at");--> statement-breakpoint
CREATE INDEX "customer_metrics_total_spent_index" ON "customer_metrics" USING btree ("total_spent");--> statement-breakpoint
CREATE INDEX "customer_metrics_cohort_month_index" ON "customer_metrics" USING btree ("cohort_month");--> statement-breakpoint
CREATE INDEX "customer_product_stats_product_id_index" ON "customer_product_stats" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "customer_product_stats_due_status_index" ON "customer_product_stats" USING btree ("due_status");--> statement-breakpoint
CREATE INDEX "omnisend_push_log_created_at_index" ON "omnisend_push_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "omnisend_push_log_segment_id_index" ON "omnisend_push_log" USING btree ("segment_id");--> statement-breakpoint
CREATE INDEX "product_affinity_product_a_index" ON "product_affinity" USING btree ("product_a");--> statement-breakpoint
CREATE INDEX "segment_members_customer_key_index" ON "segment_members" USING btree ("customer_key");--> statement-breakpoint
CREATE UNIQUE INDEX "segments_slug_index" ON "segments" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "segments_category_index" ON "segments" USING btree ("category");--> statement-breakpoint
CREATE INDEX "sync_runs_started_at_index" ON "sync_runs" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "sync_runs_type_index" ON "sync_runs" USING btree ("type");--> statement-breakpoint
CREATE INDEX "woo_customers_email_normalized_index" ON "woo_customers" USING btree ("email_normalized");--> statement-breakpoint
CREATE INDEX "woo_customers_date_modified_index" ON "woo_customers" USING btree ("date_modified");--> statement-breakpoint
CREATE INDEX "woo_order_items_order_id_index" ON "woo_order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "woo_order_items_product_id_index" ON "woo_order_items" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "woo_orders_email_normalized_index" ON "woo_orders" USING btree ("email_normalized");--> statement-breakpoint
CREATE INDEX "woo_orders_customer_id_index" ON "woo_orders" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "woo_orders_status_index" ON "woo_orders" USING btree ("status");--> statement-breakpoint
CREATE INDEX "woo_orders_date_created_index" ON "woo_orders" USING btree ("date_created");--> statement-breakpoint
CREATE INDEX "woo_orders_date_modified_index" ON "woo_orders" USING btree ("date_modified");--> statement-breakpoint
CREATE INDEX "woo_orders_date_paid_index" ON "woo_orders" USING btree ("date_paid");--> statement-breakpoint
CREATE INDEX "woo_product_categories_category_id_index" ON "woo_product_categories" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "woo_products_date_modified_index" ON "woo_products" USING btree ("date_modified");--> statement-breakpoint
CREATE INDEX "woo_products_sku_index" ON "woo_products" USING btree ("sku");