CREATE TABLE "customer_pos" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"po_no" text NOT NULL,
	"container_type" text DEFAULT '20' NOT NULL,
	"containers" integer NOT NULL,
	"blend_id" integer,
	"price_per_kg" numeric(16, 4),
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "customer_po" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "customer_po_id" integer;--> statement-breakpoint
ALTER TABLE "pack_sizes" ADD COLUMN "cbm_per_unit" numeric(10, 4) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pack_sizes" ADD COLUMN "gross_kg" numeric(14, 3);--> statement-breakpoint
ALTER TABLE "shipments" ADD COLUMN "loaded_on" date;--> statement-breakpoint
ALTER TABLE "customer_pos" ADD CONSTRAINT "customer_pos_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_pos" ADD CONSTRAINT "customer_pos_blend_id_blends_id_fk" FOREIGN KEY ("blend_id") REFERENCES "public"."blends"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_customer_po_id_customer_pos_id_fk" FOREIGN KEY ("customer_po_id") REFERENCES "public"."customer_pos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
UPDATE "pack_sizes" SET "cbm_per_unit" = CASE "code" WHEN 'SACK-25' THEN 0.05 WHEN 'SACK-50' THEN 0.09 WHEN 'SACK-60' THEN 0.105 WHEN 'SACK-65' THEN 0.115 WHEN 'TB-100x2G' THEN 0.062 ELSE "cbm_per_unit" END, "gross_kg" = CASE "code" WHEN 'SACK-25' THEN 25.3 WHEN 'SACK-50' THEN 50.4 WHEN 'SACK-60' THEN 60.5 WHEN 'SACK-65' THEN 65.5 WHEN 'TB-100x2G' THEN 6.1 ELSE "gross_kg" END WHERE "cbm_per_unit" = 0;
