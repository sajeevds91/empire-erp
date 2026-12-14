ALTER TABLE "shop_orders" ADD COLUMN "hold_reason" text;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "held_by" text;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "held_at" timestamp with time zone;