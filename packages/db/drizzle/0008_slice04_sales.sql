CREATE TYPE "public"."document_origin" AS ENUM('this_system', 'external');--> statement-breakpoint
CREATE TYPE "public"."document_status" AS ENUM('draft', 'confirmed', 'voided');--> statement-breakpoint
CREATE TYPE "public"."sunat_status" AS ENUM('not_applicable', 'pending', 'accepted', 'observed', 'rejected', 'voided');--> statement-breakpoint
CREATE TABLE "sales" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"internal_number" bigint NOT NULL,
	"voucher_type" "voucher_type" NOT NULL,
	"series" char(4),
	"correlativo" integer,
	"issue_date" date NOT NULL,
	"counterparty_id" uuid,
	"currency" char(3) DEFAULT 'PEN' NOT NULL,
	"exchange_rate" numeric(16, 4),
	"subtotal" numeric(16, 2) NOT NULL,
	"discount_amount" numeric(16, 2) DEFAULT '0.00' NOT NULL,
	"igv_rate" numeric(5, 4) DEFAULT '0.1800' NOT NULL,
	"igv_amount" numeric(16, 2) NOT NULL,
	"other_taxes_amount" numeric(16, 2) DEFAULT '0.00' NOT NULL,
	"total" numeric(16, 2) NOT NULL,
	"status" "document_status" DEFAULT 'draft' NOT NULL,
	"notes" text,
	"origin" "document_origin" DEFAULT 'this_system' NOT NULL,
	"sunat_status" "sunat_status" DEFAULT 'not_applicable' NOT NULL,
	"cdr_url" text,
	"cpe_hash" varchar(64),
	"xml_url" text,
	"ose_provider" text,
	"sunat_response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "sales_org_internal_number_unique" UNIQUE("organization_id","internal_number"),
	CONSTRAINT "sales_total_consistent" CHECK ("sales"."subtotal" - "sales"."discount_amount" + "sales"."igv_amount" + "sales"."other_taxes_amount" = "sales"."total"),
	CONSTRAINT "sales_currency_check" CHECK ("sales"."currency" IN ('PEN', 'USD')),
	CONSTRAINT "sales_currency_exchange_rate_check" CHECK ("sales"."currency" = 'PEN' OR "sales"."exchange_rate" IS NOT NULL),
	CONSTRAINT "sales_exchange_rate_positive_check" CHECK ("sales"."exchange_rate" IS NULL OR "sales"."exchange_rate" > 0),
	CONSTRAINT "sales_sunat_status_requires_number_check" CHECK ("sales"."sunat_status" = 'not_applicable' OR ("sales"."series" IS NOT NULL AND "sales"."correlativo" IS NOT NULL)),
	CONSTRAINT "sales_non_voided_requires_counterparty_check" CHECK ("sales"."status" = 'voided' OR "sales"."counterparty_id" IS NOT NULL),
	CONSTRAINT "sales_amounts_non_negative_check" CHECK ("sales"."subtotal" >= 0 AND "sales"."discount_amount" >= 0 AND "sales"."igv_amount" >= 0 AND "sales"."other_taxes_amount" >= 0 AND "sales"."total" >= 0),
	CONSTRAINT "sales_correlativo_positive_check" CHECK ("sales"."correlativo" IS NULL OR "sales"."correlativo" >= 1)
);
--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_counterparty_id_counterparties_id_fk" FOREIGN KEY ("counterparty_id") REFERENCES "public"."counterparties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sales_org_voucher_number_unique" ON "sales" USING btree ("organization_id","voucher_type","series","correlativo") WHERE "sales"."correlativo" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "sales_org_issue_date_idx" ON "sales" USING btree ("organization_id","issue_date" DESC NULLS LAST);