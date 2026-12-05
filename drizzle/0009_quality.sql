ALTER TABLE "qc_records" ALTER COLUMN "lot_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "qc_records" ADD COLUMN "stage" text DEFAULT 'intake' NOT NULL;--> statement-breakpoint
ALTER TABLE "qc_records" ADD COLUMN "shop_order_id" integer;--> statement-breakpoint
ALTER TABLE "qc_records" ADD COLUMN "appearance" text;--> statement-breakpoint
ALTER TABLE "qc_records" ADD COLUMN "liquor" text;--> statement-breakpoint
ALTER TABLE "qc_records" ADD COLUMN "photo_keys" jsonb;