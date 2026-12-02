CREATE TYPE "public"."counterparty_document_type" AS ENUM('1', '4', '6', '7', '0');--> statement-breakpoint
CREATE TABLE "counterparties" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"is_customer" boolean DEFAULT false NOT NULL,
	"is_supplier" boolean DEFAULT false NOT NULL,
	"document_type" "counterparty_document_type" NOT NULL,
	"document_number" varchar(20) NOT NULL,
	"legal_name" text NOT NULL,
	"trade_name" text,
	"address" text,
	"email" text,
	"phone" text,
	"payment_terms_days" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "counterparties_org_doc_unique" UNIQUE("organization_id","document_type","document_number"),
	CONSTRAINT "counterparties_role_check" CHECK ("counterparties"."is_customer" OR "counterparties"."is_supplier"),
	CONSTRAINT "counterparties_payment_terms_check" CHECK ("counterparties"."payment_terms_days" >= 0)
);
--> statement-breakpoint
ALTER TABLE "counterparties" ADD CONSTRAINT "counterparties_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "counterparties_org_idx" ON "counterparties" USING btree ("organization_id");