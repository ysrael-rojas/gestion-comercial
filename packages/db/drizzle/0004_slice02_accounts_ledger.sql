CREATE TYPE "public"."account_kind" AS ENUM('cash_box', 'bank', 'wallet', 'card');--> statement-breakpoint
CREATE TYPE "public"."ledger_direction" AS ENUM('in', 'out');--> statement-breakpoint
CREATE TYPE "public"."ledger_source_type" AS ENUM('payment', 'cash_session', 'adjustment', 'manual');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" "account_kind" NOT NULL,
	"name" text NOT NULL,
	"bank_name" text,
	"account_number" text,
	"cci" varchar(20),
	"currency" char(3) DEFAULT 'PEN' NOT NULL,
	"opening_balance" numeric(16, 2) DEFAULT '0.00' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "accounts_org_name_unique" UNIQUE("organization_id","name"),
	CONSTRAINT "accounts_cci_format_check" CHECK ("accounts"."cci" IS NULL OR "accounts"."cci" ~ '^[0-9]{20}$'),
	CONSTRAINT "accounts_currency_check" CHECK ("accounts"."currency" IN ('PEN', 'USD'))
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"direction" "ledger_direction" NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"currency" char(3) NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"business_date" date NOT NULL,
	"source_type" "ledger_source_type" NOT NULL,
	"source_payment_id" uuid,
	"source_cash_session_id" uuid,
	"source_adjustment_id" uuid,
	"idempotency_key" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "ledger_entries_org_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "ledger_entries_amount_positive_check" CHECK ("ledger_entries"."amount" > 0),
	CONSTRAINT "ledger_entries_currency_check" CHECK ("ledger_entries"."currency" IN ('PEN', 'USD')),
	CONSTRAINT "ledger_entries_source_consistent_check" CHECK ((
        ("ledger_entries"."source_type" = 'payment'      AND "ledger_entries"."source_payment_id"      IS NOT NULL AND "ledger_entries"."source_cash_session_id" IS NULL     AND "ledger_entries"."source_adjustment_id" IS NULL) OR
        ("ledger_entries"."source_type" = 'cash_session' AND "ledger_entries"."source_cash_session_id" IS NOT NULL AND "ledger_entries"."source_payment_id"      IS NULL     AND "ledger_entries"."source_adjustment_id" IS NULL) OR
        ("ledger_entries"."source_type" = 'adjustment'   AND "ledger_entries"."source_adjustment_id"   IS NOT NULL AND "ledger_entries"."source_payment_id"      IS NULL     AND "ledger_entries"."source_cash_session_id" IS NULL) OR
        ("ledger_entries"."source_type" = 'manual'       AND "ledger_entries"."source_payment_id"      IS NULL     AND "ledger_entries"."source_cash_session_id" IS NULL     AND "ledger_entries"."source_adjustment_id" IS NULL)
      ))
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_org_idx" ON "accounts" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "ledger_entries_org_account_date_idx" ON "ledger_entries" USING btree ("organization_id","account_id","business_date");--> statement-breakpoint
CREATE INDEX "ledger_entries_org_date_idx" ON "ledger_entries" USING btree ("organization_id","business_date");