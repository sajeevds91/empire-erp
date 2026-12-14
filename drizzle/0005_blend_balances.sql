CREATE TABLE "blend_balance_sources" (
	"id" serial PRIMARY KEY NOT NULL,
	"balance_id" integer NOT NULL,
	"lot_id" integer NOT NULL,
	"standard_id" integer,
	"kg" numeric(14, 3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "blend_balances" (
	"id" serial PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"blend_id" integer NOT NULL,
	"order_id" integer,
	"shipment_id" integer,
	"kg" numeric(14, 3) NOT NULL,
	"remaining_kg" numeric(14, 3) NOT NULL,
	"cost_per_kg" numeric(16, 4) NOT NULL,
	"location" text,
	"notes" text,
	"created_on" date NOT NULL,
	"by" text NOT NULL,
	CONSTRAINT "blend_balances_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "blend_balance_sources" ADD CONSTRAINT "blend_balance_sources_balance_id_blend_balances_id_fk" FOREIGN KEY ("balance_id") REFERENCES "public"."blend_balances"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blend_balance_sources" ADD CONSTRAINT "blend_balance_sources_lot_id_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blend_balance_sources" ADD CONSTRAINT "blend_balance_sources_standard_id_tea_standards_id_fk" FOREIGN KEY ("standard_id") REFERENCES "public"."tea_standards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blend_balances" ADD CONSTRAINT "blend_balances_blend_id_blends_id_fk" FOREIGN KEY ("blend_id") REFERENCES "public"."blends"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blend_balances" ADD CONSTRAINT "blend_balances_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blend_balances" ADD CONSTRAINT "blend_balances_shipment_id_shipments_id_fk" FOREIGN KEY ("shipment_id") REFERENCES "public"."shipments"("id") ON DELETE no action ON UPDATE no action;