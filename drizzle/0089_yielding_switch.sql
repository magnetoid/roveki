CREATE TABLE "order_draft_items" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"draft_id" integer NOT NULL,
	"product_id" integer,
	"variation_id" integer,
	"name" text,
	"sku" text,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_amount" numeric(14, 4)
);
--> statement-breakpoint
CREATE TABLE "order_drafts" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"customer_key" text,
	"company_name" text,
	"deal_id" integer,
	"status" text DEFAULT 'draft' NOT NULL,
	"currency" text,
	"coupon_code" text,
	"note" text,
	"customer_note" text,
	"woo_order_id" integer,
	"pay_url" text,
	"sent_at" timestamp with time zone,
	"owner_id" integer,
	"created_by" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "order_draft_items" ADD CONSTRAINT "order_draft_items_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_draft_items" ADD CONSTRAINT "order_draft_items_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_drafts" ADD CONSTRAINT "order_drafts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_drafts" ADD CONSTRAINT "order_drafts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_draft_items_draft_idx" ON "order_draft_items" USING btree ("draft_id");--> statement-breakpoint
CREATE INDEX "order_drafts_status_idx" ON "order_drafts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "order_drafts_customer_idx" ON "order_drafts" USING btree ("customer_key");--> statement-breakpoint
CREATE INDEX "order_drafts_deal_idx" ON "order_drafts" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "order_drafts_woo_order_idx" ON "order_drafts" USING btree ("woo_order_id");--> statement-breakpoint
CREATE TRIGGER "order_drafts_touch_updated_at" BEFORE UPDATE ON "order_drafts" FOR EACH ROW EXECUTE FUNCTION touch_updated_at();