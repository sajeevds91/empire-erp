CREATE TABLE "applicants" (
	"id" serial PRIMARY KEY NOT NULL,
	"vacancy_id" integer NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"stage" text DEFAULT 'applied' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bills" (
	"id" serial PRIMARY KEY NOT NULL,
	"bill_no" text NOT NULL,
	"supplier_id" integer NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"issued_on" date NOT NULL,
	"due_on" date NOT NULL,
	"currency" text DEFAULT 'KES' NOT NULL,
	"amount" numeric(16, 4) NOT NULL,
	"etims_no" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"po_id" integer,
	"approved_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "compliance_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"period" text NOT NULL,
	"code" text NOT NULL,
	"title" text NOT NULL,
	"authority" text NOT NULL,
	"due_on" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"done_on" date,
	"done_by" text,
	"ref" text
);
--> statement-breakpoint
CREATE TABLE "downtime" (
	"id" serial PRIMARY KEY NOT NULL,
	"machine_id" integer NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"hours_per_day" numeric(4, 2) NOT NULL,
	"reason" text NOT NULL,
	"notes" text,
	"by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" serial PRIMARY KEY NOT NULL,
	"staff_no" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"department" text NOT NULL,
	"job_title" text,
	"pay_basis" text NOT NULL,
	"rate" numeric(16, 4) NOT NULL,
	"pay_method" text DEFAULT 'bank' NOT NULL,
	"phone" text,
	"started_on" date,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_staff_no_unique" UNIQUE("staff_no")
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" serial PRIMARY KEY NOT NULL,
	"invoice_no" text NOT NULL,
	"customer_id" integer NOT NULL,
	"order_id" integer,
	"shipment_id" integer,
	"issued_on" date NOT NULL,
	"due_on" date NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"amount" numeric(16, 4) NOT NULL,
	"paid" numeric(16, 4) DEFAULT 0 NOT NULL,
	"etims_ref" text,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_invoice_no_unique" UNIQUE("invoice_no")
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" serial PRIMARY KEY NOT NULL,
	"company" text NOT NULL,
	"contact" text,
	"country" text,
	"email" text,
	"source" text NOT NULL,
	"stage" text DEFAULT 'new' NOT NULL,
	"owner" text,
	"est_kg_month" numeric(14, 3),
	"est_value" numeric(16, 4),
	"next_step" text,
	"next_on" date,
	"customer_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "machines" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"work_centre" text NOT NULL,
	"rate_unit" text DEFAULT 'kg_h' NOT NULL,
	"rated_speed" numeric(10, 2) NOT NULL,
	"bag_grams" numeric(6, 2),
	"hours_per_day" numeric(4, 2) DEFAULT 20.5 NOT NULL,
	"efficiency_pct" numeric(5, 2) DEFAULT 80 NOT NULL,
	"crew_size" integer DEFAULT 4 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "machines_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "muster" (
	"id" serial PRIMARY KEY NOT NULL,
	"work_date" date NOT NULL,
	"shift" text DEFAULT 'day' NOT NULL,
	"employee_id" integer NOT NULL,
	"shop_order_id" integer,
	"days" numeric(4, 2) DEFAULT 1 NOT NULL,
	"by" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pack_bom" (
	"id" serial PRIMARY KEY NOT NULL,
	"pack_size_id" integer NOT NULL,
	"item_id" integer NOT NULL,
	"qty_per_unit" numeric(14, 4) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "packaging_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"unit" text DEFAULT 'pcs' NOT NULL,
	"on_hand" numeric(14, 3) DEFAULT 0 NOT NULL,
	"reorder_level" numeric(14, 3) DEFAULT 0 NOT NULL,
	"unit_cost" numeric(16, 4) DEFAULT 0 NOT NULL,
	"supplier_id" integer,
	CONSTRAINT "packaging_items_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" serial PRIMARY KEY NOT NULL,
	"invoice_id" integer NOT NULL,
	"paid_on" date NOT NULL,
	"amount" numeric(16, 4) NOT NULL,
	"method" text NOT NULL,
	"ref" text,
	"by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "po_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"po_id" integer NOT NULL,
	"item_id" integer NOT NULL,
	"qty" numeric(14, 3) NOT NULL,
	"unit_cost" numeric(16, 4) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"po_no" text NOT NULL,
	"supplier_id" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"ordered_on" date,
	"expected_on" date,
	"received_on" date,
	"currency" text DEFAULT 'KES' NOT NULL,
	"notes" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_orders_po_no_unique" UNIQUE("po_no")
);
--> statement-breakpoint
CREATE TABLE "shipment_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"shipment_id" integer NOT NULL,
	"order_id" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shipments" (
	"id" serial PRIMARY KEY NOT NULL,
	"shipment_no" text NOT NULL,
	"container_no" text,
	"container_size" text DEFAULT '20' NOT NULL,
	"forwarder_id" integer,
	"vessel" text,
	"bl_no" text,
	"destination" text,
	"cutoff_on" date,
	"etd" date,
	"eta" date,
	"status" text DEFAULT 'planned' NOT NULL,
	"docs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"shipped_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipments_shipment_no_unique" UNIQUE("shipment_no")
);
--> statement-breakpoint
CREATE TABLE "shop_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"shop_order_no" text NOT NULL,
	"order_id" integer NOT NULL,
	"order_line_id" integer,
	"blend_id" integer NOT NULL,
	"pack_size_id" integer NOT NULL,
	"kg" numeric(14, 3) NOT NULL,
	"units" integer NOT NULL,
	"machine_id" integer,
	"crew_needed" integer DEFAULT 0 NOT NULL,
	"materials_complete_on" date,
	"inspection_on" date,
	"cargo_cutoff_on" date NOT NULL,
	"planned_start" timestamp with time zone,
	"planned_finish" timestamp with time zone,
	"status" text DEFAULT 'planned' NOT NULL,
	"late" boolean DEFAULT false NOT NULL,
	"kg_out" numeric(14, 3),
	"loss_pct" numeric(6, 2),
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shop_orders_shop_order_no_unique" UNIQUE("shop_order_no")
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"kra_pin" text,
	"etims_status" text DEFAULT 'pending' NOT NULL,
	"contact" text,
	"phone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "vacancies" (
	"id" serial PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"department" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"opened_on" date NOT NULL
);
--> statement-breakpoint
ALTER TABLE "applicants" ADD CONSTRAINT "applicants_vacancy_id_vacancies_id_fk" FOREIGN KEY ("vacancy_id") REFERENCES "public"."vacancies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_po_id_purchase_orders_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "downtime" ADD CONSTRAINT "downtime_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "leads" ADD CONSTRAINT "leads_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "muster" ADD CONSTRAINT "muster_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "muster" ADD CONSTRAINT "muster_shop_order_id_shop_orders_id_fk" FOREIGN KEY ("shop_order_id") REFERENCES "public"."shop_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pack_bom" ADD CONSTRAINT "pack_bom_pack_size_id_pack_sizes_id_fk" FOREIGN KEY ("pack_size_id") REFERENCES "public"."pack_sizes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pack_bom" ADD CONSTRAINT "pack_bom_item_id_packaging_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."packaging_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "packaging_items" ADD CONSTRAINT "packaging_items_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "po_lines" ADD CONSTRAINT "po_lines_po_id_purchase_orders_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "po_lines" ADD CONSTRAINT "po_lines_item_id_packaging_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."packaging_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_orders" ADD CONSTRAINT "shipment_orders_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipment_orders" ADD CONSTRAINT "shipment_orders_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_forwarder_id_suppliers_id_fk" FOREIGN KEY ("forwarder_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD CONSTRAINT "shop_orders_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD CONSTRAINT "shop_orders_order_line_id_order_lines_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."order_lines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD CONSTRAINT "shop_orders_blend_id_blends_id_fk" FOREIGN KEY ("blend_id") REFERENCES "public"."blends"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD CONSTRAINT "shop_orders_pack_size_id_pack_sizes_id_fk" FOREIGN KEY ("pack_size_id") REFERENCES "public"."pack_sizes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD CONSTRAINT "shop_orders_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "compliance_key" ON "compliance_items" USING btree ("period","code");--> statement-breakpoint
CREATE UNIQUE INDEX "muster_key" ON "muster" USING btree ("work_date","shift","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pack_bom_key" ON "pack_bom" USING btree ("pack_size_id","item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shipment_orders_order" ON "shipment_orders" USING btree ("order_id");