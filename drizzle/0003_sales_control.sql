ALTER TABLE "customers" ADD COLUMN "owner_id" integer;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "machine_id" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "owner_id" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "required_delivery" date;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "last_action_at" timestamp with time zone DEFAULT now();--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_machine_id_machines_id_fk" FOREIGN KEY ("machine_id") REFERENCES "public"."machines"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
UPDATE "orders" SET "last_action_at" = COALESCE((SELECT max("created_at") FROM "order_events" WHERE "order_events"."order_id" = "orders"."id"), "orders"."created_at");
