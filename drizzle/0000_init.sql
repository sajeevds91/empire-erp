CREATE TABLE "auction_imports" (
	"id" serial PRIMARY KEY NOT NULL,
	"file_name" text NOT NULL,
	"sale_no" text,
	"rows_read" integer NOT NULL,
	"prices_added" integer NOT NULL,
	"lots_added" integer NOT NULL,
	"duplicates" integer NOT NULL,
	"rejected" jsonb NOT NULL,
	"by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auction_prices" (
	"id" serial PRIMARY KEY NOT NULL,
	"sale_no" text NOT NULL,
	"sale_date" date NOT NULL,
	"broker" text NOT NULL,
	"broker_lot" text NOT NULL,
	"garden" text,
	"grade" text,
	"buyer" text,
	"kg" numeric(14, 3),
	"price_per_kg" numeric(16, 4),
	"status" text
);
--> statement-breakpoint
CREATE TABLE "blend_components" (
	"id" serial PRIMARY KEY NOT NULL,
	"blend_id" integer NOT NULL,
	"standard_id" integer NOT NULL,
	"percent" numeric(7, 4) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "blends" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"product_type" text DEFAULT 'bulk' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"taster_notes" text,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "blends_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "companies" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	CONSTRAINT "companies_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"country" text,
	"contact_email" text,
	"currency" text DEFAULT 'USD' NOT NULL,
	"payment_terms" text DEFAULT 'CAD' NOT NULL,
	"credit_limit" numeric(16, 4) DEFAULT 0 NOT NULL,
	"outstanding" numeric(16, 4) DEFAULT 0 NOT NULL,
	"overdue" numeric(16, 4) DEFAULT 0 NOT NULL,
	"credit_hold" boolean DEFAULT false NOT NULL,
	"portal_token" text,
	"phone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_code_unique" UNIQUE("code"),
	CONSTRAINT "customers_portal_token_unique" UNIQUE("portal_token")
);
--> statement-breakpoint
CREATE TABLE "follow_ups" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"order_id" integer,
	"due_at" timestamp with time zone NOT NULL,
	"reason" text NOT NULL,
	"owner" text DEFAULT 'sales' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"outcome" text,
	"done_by" text,
	"done_at" timestamp with time zone,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lots" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"source" text DEFAULT 'auction' NOT NULL,
	"sale_no" text,
	"sale_date" date NOT NULL,
	"broker" text,
	"broker_lot" text,
	"garden" text,
	"grade" text,
	"invoice_no" text,
	"standard_id" integer,
	"packages" integer,
	"total_kg" numeric(14, 3) NOT NULL,
	"remaining_kg" numeric(14, 3) NOT NULL,
	"auction_price_per_kg" numeric(16, 4) NOT NULL,
	"levy_per_kg" numeric(16, 4) DEFAULT 0 NOT NULL,
	"cost_per_kg" numeric(16, 4) NOT NULL,
	"warehouse" text,
	"location" text,
	"pallet_tag" text,
	"qc_status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_allocations" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_line_id" integer NOT NULL,
	"lot_id" integer NOT NULL,
	"kg" numeric(14, 3) NOT NULL,
	"cost_per_kg" numeric(16, 4) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"blend_id" integer NOT NULL,
	"pack_size_id" integer NOT NULL,
	"units" integer NOT NULL,
	"kg" numeric(14, 3) NOT NULL,
	"price_per_kg" numeric(16, 4) NOT NULL,
	"costing" jsonb
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_id" integer NOT NULL,
	"order_no" text NOT NULL,
	"customer_id" integer NOT NULL,
	"incoterm" text DEFAULT 'FOB' NOT NULL,
	"destination" text,
	"currency" text DEFAULT 'USD' NOT NULL,
	"status" text DEFAULT 'enquiry' NOT NULL,
	"ship_by" date,
	"coordinator" text,
	"notes" text,
	"source" text DEFAULT 'erp' NOT NULL,
	"requested_items" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_order_no_unique" UNIQUE("order_no")
);
--> statement-breakpoint
CREATE TABLE "pack_sizes" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"product_type" text NOT NULL,
	"net_kg" numeric(14, 3) NOT NULL,
	"cost_per_unit" numeric(16, 4) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "pack_sizes_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "pnl_reports" (
	"id" serial PRIMARY KEY NOT NULL,
	"company_code" text NOT NULL,
	"period" text NOT NULL,
	"currency" text NOT NULL,
	"lines" jsonb NOT NULL,
	"ytd_lines" jsonb,
	"source" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "proforma_invoices" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_id" integer NOT NULL,
	"pi_no" text NOT NULL,
	"total" numeric(16, 4) NOT NULL,
	"currency" text NOT NULL,
	"issued_by" text NOT NULL,
	"override_reason" text,
	"override_by" text,
	"blockers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proforma_invoices_pi_no_unique" UNIQUE("pi_no")
);
--> statement-breakpoint
CREATE TABLE "qc_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"lot_id" integer NOT NULL,
	"result" text NOT NULL,
	"moisture_pct" numeric(5, 2),
	"notes" text,
	"by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "samples" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"blend_id" integer,
	"description" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"courier_ref" text,
	"sent_on" date,
	"feedback" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" serial PRIMARY KEY NOT NULL,
	"lot_id" integer NOT NULL,
	"kind" text NOT NULL,
	"kg" numeric(14, 3) NOT NULL,
	"order_id" integer,
	"reason" text,
	"by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tea_standards" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"grade" text,
	"estimate_per_kg" numeric(16, 4),
	CONSTRAINT "tea_standards_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"password_hash" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"must_change_password" boolean DEFAULT false NOT NULL,
	"session_version" integer DEFAULT 1 NOT NULL,
	"failed_logins" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "blend_components" ADD CONSTRAINT "blend_components_blend_id_blends_id_fk" FOREIGN KEY ("blend_id") REFERENCES "public"."blends"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blend_components" ADD CONSTRAINT "blend_components_standard_id_tea_standards_id_fk" FOREIGN KEY ("standard_id") REFERENCES "public"."tea_standards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lots" ADD CONSTRAINT "lots_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lots" ADD CONSTRAINT "lots_standard_id_tea_standards_id_fk" FOREIGN KEY ("standard_id") REFERENCES "public"."tea_standards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_allocations" ADD CONSTRAINT "order_allocations_order_line_id_order_lines_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."order_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_allocations" ADD CONSTRAINT "order_allocations_lot_id_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_blend_id_blends_id_fk" FOREIGN KEY ("blend_id") REFERENCES "public"."blends"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_pack_size_id_pack_sizes_id_fk" FOREIGN KEY ("pack_size_id") REFERENCES "public"."pack_sizes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proforma_invoices" ADD CONSTRAINT "proforma_invoices_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qc_records" ADD CONSTRAINT "qc_records_lot_id_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "samples" ADD CONSTRAINT "samples_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "samples" ADD CONSTRAINT "samples_blend_id_blends_id_fk" FOREIGN KEY ("blend_id") REFERENCES "public"."blends"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_lot_id_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "auction_prices_key" ON "auction_prices" USING btree ("sale_no","broker","broker_lot");--> statement-breakpoint
CREATE INDEX "follow_ups_due_idx" ON "follow_ups" USING btree ("status","due_at");--> statement-breakpoint
CREATE UNIQUE INDEX "lots_auction_key" ON "lots" USING btree ("sale_no","broker","broker_lot");--> statement-breakpoint
CREATE INDEX "lots_standard_idx" ON "lots" USING btree ("standard_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pnl_company_period" ON "pnl_reports" USING btree ("company_code","period");