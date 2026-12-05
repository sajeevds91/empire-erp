CREATE TABLE "production_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"shop_order_id" integer NOT NULL,
	"machine_id" integer,
	"work_date" date NOT NULL,
	"shift" text DEFAULT 'day' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"kg_done" numeric(14, 3) NOT NULL,
	"downtime_minutes" integer DEFAULT 0 NOT NULL,
	"downtime_reason" text,
	"notes" text,
	"by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "production_logs" ADD CONSTRAINT "production_logs_shop_order_id_shop_orders_id_fk" FOREIGN KEY ("shop_order_id") REFERENCES "public"."shop_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "production_logs" ADD CONSTRAINT "production_logs_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "production_logs_machine_idx" ON "production_logs" USING btree ("machine_id","work_date");