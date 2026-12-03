CREATE TYPE "public"."cash_session_status" AS ENUM('open', 'closed');--> statement-breakpoint
CREATE TABLE "cash_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"status" "cash_session_status" DEFAULT 'open' NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"opened_by" uuid NOT NULL,
	"opening_amount" numeric(16, 2) NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"expected_amount" numeric(16, 2),
	"counted_amount" numeric(16, 2),
	"difference_amount" numeric(16, 2),
	"denomination_counts" jsonb,
	"closing_note" text,
	"open_idempotency_key" text,
	"close_idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone,
	CONSTRAINT "cash_sessions_opening_amount_non_negative_check" CHECK ("cash_sessions"."opening_amount" >= 0),
	CONSTRAINT "cash_sessions_closed_fields_consistent_check" CHECK (("cash_sessions"."status" = 'open' AND "cash_sessions"."closed_at" IS NULL) OR ("cash_sessions"."status" = 'closed' AND "cash_sessions"."closed_at" IS NOT NULL AND "cash_sessions"."closed_by" IS NOT NULL AND "cash_sessions"."expected_amount" IS NOT NULL AND "cash_sessions"."counted_amount" IS NOT NULL AND "cash_sessions"."difference_amount" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "cash_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"cash_session_id" uuid NOT NULL,
	"direction" "ledger_direction" NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"reason" text NOT NULL,
	"approved_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "cash_adjustments_amount_positive_check" CHECK ("cash_adjustments"."amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_adjustments" ADD CONSTRAINT "cash_adjustments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_adjustments" ADD CONSTRAINT "cash_adjustments_cash_session_id_cash_sessions_id_fk" FOREIGN KEY ("cash_session_id") REFERENCES "public"."cash_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_sessions_one_open_per_account_unique" ON "cash_sessions" USING btree ("organization_id","account_id") WHERE "cash_sessions"."status" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "cash_sessions_org_open_idempotency_unique" ON "cash_sessions" USING btree ("organization_id","open_idempotency_key") WHERE "cash_sessions"."open_idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_sessions_org_close_idempotency_unique" ON "cash_sessions" USING btree ("organization_id","close_idempotency_key") WHERE "cash_sessions"."close_idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "cash_sessions_org_opened_at_idx" ON "cash_sessions" USING btree ("organization_id","opened_at");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_adjustments_one_per_session_unique" ON "cash_adjustments" USING btree ("organization_id","cash_session_id");--> statement-breakpoint
CREATE INDEX "cash_adjustments_org_session_idx" ON "cash_adjustments" USING btree ("organization_id","cash_session_id");--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_source_cash_session_id_cash_sessions_id_fk" FOREIGN KEY ("source_cash_session_id") REFERENCES "public"."cash_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_source_adjustment_id_cash_adjustments_id_fk" FOREIGN KEY ("source_adjustment_id") REFERENCES "public"."cash_adjustments"("id") ON DELETE no action ON UPDATE no action;