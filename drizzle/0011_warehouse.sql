CREATE TABLE "pallet_moves" (
	"id" serial PRIMARY KEY NOT NULL,
	"pallet_id" integer NOT NULL,
	"kind" text NOT NULL,
	"from_row_id" integer,
	"from_bay" integer,
	"from_level" integer,
	"to_row_id" integer,
	"to_bay" integer,
	"to_level" integer,
	"reason" text,
	"by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pallets" (
	"id" serial PRIMARY KEY NOT NULL,
	"row_id" integer NOT NULL,
	"bay" integer NOT NULL,
	"level" integer NOT NULL,
	"kind" text NOT NULL,
	"lot_id" integer,
	"item_id" integer,
	"shop_order_id" integer,
	"qty" numeric(14, 3) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "position_flags" (
	"id" serial PRIMARY KEY NOT NULL,
	"row_id" integer NOT NULL,
	"bay" integer NOT NULL,
	"level" integer NOT NULL,
	"state" text NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "rack_rows" (
	"id" serial PRIMARY KEY NOT NULL,
	"warehouse_id" integer NOT NULL,
	"label" text NOT NULL,
	"bays" integer NOT NULL,
	"levels" integer NOT NULL,
	"zone_standard_id" integer,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stock_count_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"count_id" integer NOT NULL,
	"row_id" integer NOT NULL,
	"bay" integer NOT NULL,
	"level" integer NOT NULL,
	"expected_pallet_id" integer,
	"expected_lot_id" integer,
	"expected_kg" numeric(14, 3),
	"counted" boolean DEFAULT false NOT NULL,
	"counted_empty" boolean DEFAULT false NOT NULL,
	"counted_lot_id" integer,
	"counted_kg" numeric(14, 3),
	"discrepancy" text,
	"counted_by" text
);
--> statement-breakpoint
CREATE TABLE "stock_counts" (
	"id" serial PRIMARY KEY NOT NULL,
	"warehouse_id" integer NOT NULL,
	"scope" text NOT NULL,
	"row_id" integer,
	"status" text DEFAULT 'open' NOT NULL,
	"started_by" text NOT NULL,
	"submitted_by" text,
	"submitted_at" timestamp with time zone,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"accuracy_pct" numeric(5, 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "warehouses" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "warehouses_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "pallets" ADD CONSTRAINT "pallets_row_id_rack_rows_id_fk" FOREIGN KEY ("row_id") REFERENCES "public"."rack_rows"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pallets" ADD CONSTRAINT "pallets_lot_id_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pallets" ADD CONSTRAINT "pallets_item_id_packaging_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."packaging_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pallets" ADD CONSTRAINT "pallets_shop_order_id_shop_orders_id_fk" FOREIGN KEY ("shop_order_id") REFERENCES "public"."shop_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "position_flags" ADD CONSTRAINT "position_flags_row_id_rack_rows_id_fk" FOREIGN KEY ("row_id") REFERENCES "public"."rack_rows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rack_rows" ADD CONSTRAINT "rack_rows_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rack_rows" ADD CONSTRAINT "rack_rows_zone_standard_id_tea_standards_id_fk" FOREIGN KEY ("zone_standard_id") REFERENCES "public"."tea_standards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_count_id_stock_counts_id_fk" FOREIGN KEY ("count_id") REFERENCES "public"."stock_counts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_row_id_rack_rows_id_fk" FOREIGN KEY ("row_id") REFERENCES "public"."rack_rows"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pallets_position" ON "pallets" USING btree ("row_id","bay","level");--> statement-breakpoint
CREATE INDEX "pallets_lot" ON "pallets" USING btree ("lot_id");--> statement-breakpoint
CREATE UNIQUE INDEX "position_flags_position" ON "position_flags" USING btree ("row_id","bay","level");--> statement-breakpoint
CREATE UNIQUE INDEX "rack_rows_label" ON "rack_rows" USING btree ("warehouse_id","label");--> statement-breakpoint
CREATE INDEX "stock_count_lines_count" ON "stock_count_lines" USING btree ("count_id");