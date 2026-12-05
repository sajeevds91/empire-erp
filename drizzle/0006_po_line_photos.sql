ALTER TABLE "packaging_items" ADD COLUMN "photo_key" text;--> statement-breakpoint
ALTER TABLE "po_lines" ADD COLUMN "received_qty" numeric(14, 3);--> statement-breakpoint
ALTER TABLE "po_lines" ADD COLUMN "received_on" date;--> statement-breakpoint
ALTER TABLE "po_lines" ADD COLUMN "received_by" text;--> statement-breakpoint
ALTER TABLE "po_lines" ADD COLUMN "photo_key" text;--> statement-breakpoint
UPDATE "po_lines" SET "received_qty" = "po_lines"."qty", "received_on" = "purchase_orders"."received_on" FROM "purchase_orders" WHERE "purchase_orders"."id" = "po_lines"."po_id" AND "purchase_orders"."status" = 'received';
