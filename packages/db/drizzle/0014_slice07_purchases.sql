CREATE TABLE "purchases" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"internal_number" bigint NOT NULL,
	"supplier_id" uuid NOT NULL,
	"voucher_type" "voucher_type" NOT NULL,
	"series" char(4) NOT NULL,
	"correlativo" integer NOT NULL,
	"issue_date" date NOT NULL,
	"currency" char(3) DEFAULT 'PEN' NOT NULL,
	"exchange_rate" numeric(16, 4),
	"subtotal" numeric(16, 2) NOT NULL,
	"discount_amount" numeric(16, 2) DEFAULT '0.00' NOT NULL,
	"igv_rate" numeric(5, 4) DEFAULT '0.1800' NOT NULL,
	"igv_amount" numeric(16, 2) NOT NULL,
	"other_taxes_amount" numeric(16, 2) DEFAULT '0.00' NOT NULL,
	"total" numeric(16, 2) NOT NULL,
	"is_credit_fiscal" boolean DEFAULT false NOT NULL,
	"status" "document_status" DEFAULT 'confirmed' NOT NULL,
	"notes" text,
	"detraccion_amount" numeric(16, 2) DEFAULT '0.00' NOT NULL,
	"detraccion_rate" numeric(5, 4),
	"detraccion_bank_account" text,
	"retencion_amount" numeric(16, 2) DEFAULT '0.00' NOT NULL,
	"percepcion_amount" numeric(16, 2) DEFAULT '0.00' NOT NULL,
	"origin" "document_origin" DEFAULT 'external' NOT NULL,
	"sunat_status" "sunat_status" DEFAULT 'accepted' NOT NULL,
	"cdr_url" text,
	"cpe_hash" varchar(64),
	"xml_url" text,
	"ose_provider" text,
	"sunat_response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone,
	"updated_by" uuid,
	CONSTRAINT "purchases_org_internal_number_unique" UNIQUE("organization_id","internal_number"),
	CONSTRAINT "purchases_org_supplier_voucher_unique" UNIQUE("organization_id","supplier_id","voucher_type","series","correlativo"),
	CONSTRAINT "purchases_total_consistent" CHECK ("purchases"."subtotal" - "purchases"."discount_amount" + "purchases"."igv_amount" + "purchases"."other_taxes_amount" = "purchases"."total"),
	CONSTRAINT "purchases_currency_check" CHECK ("purchases"."currency" IN ('PEN', 'USD')),
	CONSTRAINT "purchases_currency_exchange_rate_check" CHECK ("purchases"."currency" = 'PEN' OR "purchases"."exchange_rate" IS NOT NULL),
	CONSTRAINT "purchases_exchange_rate_positive_check" CHECK ("purchases"."exchange_rate" IS NULL OR "purchases"."exchange_rate" > 0),
	CONSTRAINT "purchases_amounts_non_negative_check" CHECK ("purchases"."subtotal" >= 0 AND "purchases"."discount_amount" >= 0 AND "purchases"."igv_amount" >= 0 AND "purchases"."other_taxes_amount" >= 0 AND "purchases"."total" >= 0 AND "purchases"."detraccion_amount" >= 0 AND "purchases"."retencion_amount" >= 0 AND "purchases"."percepcion_amount" >= 0),
	CONSTRAINT "purchases_correlativo_positive_check" CHECK ("purchases"."correlativo" >= 1)
);
--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_supplier_id_counterparties_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."counterparties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "purchases_org_issue_date_idx" ON "purchases" USING btree ("organization_id","issue_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "purchases_org_supplier_idx" ON "purchases" USING btree ("organization_id","supplier_id");--> statement-breakpoint
ALTER TABLE "payment_obligations" ADD CONSTRAINT "payment_obligations_purchase_id_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."purchases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_purchase_id_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."purchases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_obligations_org_purchase_idx" ON "payment_obligations" USING btree ("organization_id","purchase_id");--> statement-breakpoint
CREATE INDEX "payments_org_purchase_idx" ON "payments" USING btree ("organization_id","purchase_id");