CREATE TABLE "purchase_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"purpose" text NOT NULL,
	"order_id" integer,
	"standard_id" integer NOT NULL,
	"sale_no" text,
	"sale_date" date NOT NULL,
	"broker" text,
	"broker_lot" text,
	"garden" text,
	"grade" text,
	"kg" numeric(14, 3) NOT NULL,
	"price_per_kg" numeric(16, 4) NOT NULL,
	"notes" text,
	"status" text NOT NULL,
	"requested_by" text NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"lot_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_standard_id_tea_standards_id_fk" FOREIGN KEY ("standard_id") REFERENCES "public"."tea_standards"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_lot_id_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."lots"("id") ON DELETE no action ON UPDATE no action;