CREATE TABLE "qbo_connection" (
	"id" serial PRIMARY KEY NOT NULL,
	"mode" text DEFAULT 'sample' NOT NULL,
	"realm_id" text,
	"access_token_enc" text,
	"refresh_token_enc" text,
	"expires_at" timestamp with time zone,
	"connected_by" text,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "qbo_customer_map" (
	"id" serial PRIMARY KEY NOT NULL,
	"customer_id" integer NOT NULL,
	"qbo_customer_id" text NOT NULL,
	"qbo_name" text NOT NULL,
	"how" text DEFAULT 'auto' NOT NULL,
	CONSTRAINT "qbo_customer_map_customer_id_unique" UNIQUE("customer_id"),
	CONSTRAINT "qbo_customer_map_qbo_customer_id_unique" UNIQUE("qbo_customer_id")
);
--> statement-breakpoint
CREATE TABLE "qbo_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"entity" text NOT NULL,
	"qbo_id" text NOT NULL,
	"doc_number" text,
	"name" text,
	"txn_date" date,
	"due_date" date,
	"amount" numeric(16, 4) DEFAULT 0 NOT NULL,
	"balance" numeric(16, 4) DEFAULT 0 NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"exchange_rate" numeric(18, 8) DEFAULT 1 NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "qbo_customer_map" ADD CONSTRAINT "qbo_customer_map_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "qbo_records_entity_id" ON "qbo_records" USING btree ("entity","qbo_id");