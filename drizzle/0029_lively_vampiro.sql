CREATE TABLE "invoices" (
	"org_id" text DEFAULT 'default' NOT NULL,
	"project_id" text DEFAULT 'default' NOT NULL,
	"id" serial PRIMARY KEY NOT NULL,
	"customer_key" text,
	"email" text NOT NULL,
	"name" text,
	"provider" text DEFAULT 'stripe' NOT NULL,
	"stripe_invoice_id" text,
	"stripe_customer_id" text,
	"number" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"currency" text DEFAULT 'gbp' NOT NULL,
	"line_items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"subtotal" numeric(14, 4) DEFAULT '0' NOT NULL,
	"tax" numeric(14, 4),
	"total" numeric(14, 4) DEFAULT '0' NOT NULL,
	"amount_paid" numeric(14, 4) DEFAULT '0' NOT NULL,
	"memo" text,
	"hosted_invoice_url" text,
	"invoice_pdf" text,
	"due_date" timestamp with time zone,
	"created_by" integer,
	"finalized_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"voided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now(),
	"updated_at" timestamp with time zone DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoices_customer_idx" ON "invoices" USING btree ("customer_key");--> statement-breakpoint
CREATE INDEX "invoices_status_idx" ON "invoices" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_stripe_id_uq" ON "invoices" USING btree ("stripe_invoice_id");