ALTER TABLE "purchase_orders" ADD COLUMN "sourcing" text DEFAULT 'local' NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "origin" text;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "ship_date" date;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "eta" date;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "port" text;--> statement-breakpoint
ALTER TABLE "purchase_orders" ADD COLUMN "clearance" text DEFAULT 'pending' NOT NULL;