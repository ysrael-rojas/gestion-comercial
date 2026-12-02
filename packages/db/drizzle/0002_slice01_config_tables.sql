CREATE TYPE "public"."numbering_mode" AS ENUM('auto', 'manual');--> statement-breakpoint
CREATE TYPE "public"."tax_kind" AS ENUM('igv');--> statement-breakpoint
CREATE TYPE "public"."legal_threshold_kind" AS ENUM('banking_law', 'unidentified_boleta');--> statement-breakpoint
CREATE TYPE "public"."audit_action" AS ENUM('create', 'update', 'delete', 'revert');--> statement-breakpoint
CREATE TABLE "voucher_series" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"voucher_type" "voucher_type" NOT NULL,
	"series" char(4) NOT NULL,
	"numbering_mode" "numbering_mode" DEFAULT 'auto' NOT NULL,
	"starting_correlativo" integer DEFAULT 1 NOT NULL,
	"last_used_correlativo" integer DEFAULT 0 NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"is_default" boolean DEFAULT false NOT NULL,
	"external_system" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "voucher_series_org_type_series_unique" UNIQUE("organization_id","voucher_type","series"),
	CONSTRAINT "voucher_series_correlativo_check" CHECK ("voucher_series"."last_used_correlativo" >= "voucher_series"."starting_correlativo" - 1),
	CONSTRAINT "voucher_series_starting_min_check" CHECK ("voucher_series"."starting_correlativo" >= 1),
	CONSTRAINT "voucher_series_valid_dates_check" CHECK ("voucher_series"."valid_to" IS NULL OR "voucher_series"."valid_to" >= "voucher_series"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "tax_rates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "tax_kind" NOT NULL,
	"rate" numeric(5, 4) NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"legal_reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "tax_rates_valid_dates_check" CHECK ("tax_rates"."valid_to" IS NULL OR "tax_rates"."valid_to" >= "tax_rates"."valid_from"),
	CONSTRAINT "tax_rates_rate_range_check" CHECK ("tax_rates"."rate" >= 0 AND "tax_rates"."rate" < 1)
);
--> statement-breakpoint
CREATE TABLE "legal_thresholds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "legal_threshold_kind" NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"currency" char(3) DEFAULT 'PEN' NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"legal_reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "legal_thresholds_valid_dates_check" CHECK ("legal_thresholds"."valid_to" IS NULL OR "legal_thresholds"."valid_to" >= "legal_thresholds"."valid_from"),
	CONSTRAINT "legal_thresholds_amount_check" CHECK ("legal_thresholds"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "config_audit_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" "audit_action" NOT NULL,
	"changes" jsonb NOT NULL,
	"reason" text,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_by" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "voucher_series" ADD CONSTRAINT "voucher_series_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "config_audit_log" ADD CONSTRAINT "config_audit_log_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "voucher_series_default_active_unique" ON "voucher_series" USING btree ("organization_id","voucher_type") WHERE "voucher_series"."is_default" = true AND "voucher_series"."valid_to" IS NULL;--> statement-breakpoint
CREATE INDEX "config_audit_log_org_entity_changed_idx" ON "config_audit_log" USING btree ("organization_id","entity_type","changed_at" DESC NULLS LAST);