CREATE TYPE "public"."payment_method" AS ENUM('001', '003', '005', '006', '007', '008', '009', '013', '014', 'yape', 'plin');--> statement-breakpoint
CREATE TYPE "public"."obligation_kind" AS ENUM('receivable', 'payable');--> statement-breakpoint
CREATE TYPE "public"."obligation_status" AS ENUM('pending', 'partial', 'settled');--> statement-breakpoint
CREATE TYPE "public"."payment_direction" AS ENUM('in', 'out');--> statement-breakpoint
CREATE TYPE "public"."payment_kind" AS ENUM('sale', 'purchase');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('settled', 'reversed');--> statement-breakpoint
CREATE TABLE "payment_method_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"method" "payment_method" NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"display_order" integer DEFAULT 100 NOT NULL,
	"requires_reference" boolean DEFAULT false NOT NULL,
	"label_override" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone,
	CONSTRAINT "payment_method_configs_org_method_unique" UNIQUE("organization_id","method")
);
--> statement-breakpoint
CREATE TABLE "payment_obligations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" "obligation_kind" NOT NULL,
	"sale_id" uuid,
	"purchase_id" uuid,
	"due_date" date NOT NULL,
	"expected_amount" numeric(16, 2) NOT NULL,
	"status" "obligation_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "payment_obligations_exactly_one_doc_check" CHECK (("payment_obligations"."sale_id" IS NULL) <> ("payment_obligations"."purchase_id" IS NULL)),
	CONSTRAINT "payment_obligations_expected_positive_check" CHECK ("payment_obligations"."expected_amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"direction" "payment_direction" NOT NULL,
	"kind" "payment_kind" NOT NULL,
	"sale_id" uuid,
	"purchase_id" uuid,
	"account_id" uuid NOT NULL,
	"method" "payment_method" NOT NULL,
	"reference_number" text,
	"amount" numeric(16, 2) NOT NULL,
	"currency" char(3) DEFAULT 'PEN' NOT NULL,
	"exchange_rate" numeric(16, 4),
	"payment_date" date NOT NULL,
	"status" "payment_status" DEFAULT 'settled' NOT NULL,
	"idempotency_key" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "payments_org_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "payments_exactly_one_doc_check" CHECK (("payments"."sale_id" IS NULL) <> ("payments"."purchase_id" IS NULL)),
	CONSTRAINT "payments_amount_positive_check" CHECK ("payments"."amount" > 0),
	CONSTRAINT "payments_currency_check" CHECK ("payments"."currency" IN ('PEN', 'USD')),
	CONSTRAINT "payments_currency_exchange_rate_check" CHECK ("payments"."currency" = 'PEN' OR "payments"."exchange_rate" IS NOT NULL),
	CONSTRAINT "payments_exchange_rate_positive_check" CHECK ("payments"."exchange_rate" IS NULL OR "payments"."exchange_rate" > 0)
);
--> statement-breakpoint
CREATE TABLE "payment_allocations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"obligation_id" uuid NOT NULL,
	"allocated_amount" numeric(16, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_allocations_positive_check" CHECK ("payment_allocations"."allocated_amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "payment_method_configs" ADD CONSTRAINT "payment_method_configs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_obligations" ADD CONSTRAINT "payment_obligations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_obligations" ADD CONSTRAINT "payment_obligations_sale_id_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_sale_id_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_obligation_id_payment_obligations_id_fk" FOREIGN KEY ("obligation_id") REFERENCES "public"."payment_obligations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_method_configs_org_order_idx" ON "payment_method_configs" USING btree ("organization_id","display_order");--> statement-breakpoint
CREATE INDEX "payment_obligations_org_sale_idx" ON "payment_obligations" USING btree ("organization_id","sale_id");--> statement-breakpoint
CREATE INDEX "payment_obligations_org_status_due_idx" ON "payment_obligations" USING btree ("organization_id","status","due_date");--> statement-breakpoint
CREATE INDEX "payments_org_date_idx" ON "payments" USING btree ("organization_id","payment_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "payments_org_sale_idx" ON "payments" USING btree ("organization_id","sale_id");--> statement-breakpoint
CREATE INDEX "payments_org_creator_date_idx" ON "payments" USING btree ("organization_id","created_by","payment_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "payment_allocations_org_payment_idx" ON "payment_allocations" USING btree ("organization_id","payment_id");--> statement-breakpoint
CREATE INDEX "payment_allocations_org_obligation_idx" ON "payment_allocations" USING btree ("organization_id","obligation_id");--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_source_payment_id_payments_id_fk" FOREIGN KEY ("source_payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;