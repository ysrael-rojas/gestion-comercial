CREATE TYPE "public"."payment_receipt_status" AS ENUM('issued', 'voided');--> statement-breakpoint
CREATE TABLE "payment_receipts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"organization_id" uuid NOT NULL,
	"receipt_number" text NOT NULL,
	"sequence_number" integer NOT NULL,
	"direction" "payment_direction" NOT NULL,
	"sale_id" uuid,
	"purchase_id" uuid,
	"payment_date" date NOT NULL,
	"currency" char(3) DEFAULT 'PEN' NOT NULL,
	"total_amount" numeric(16, 2) NOT NULL,
	"status" "payment_receipt_status" DEFAULT 'issued' NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_reason" text,
	"snapshot_json" jsonb NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	CONSTRAINT "payment_receipts_org_number_unique" UNIQUE("organization_id","receipt_number"),
	CONSTRAINT "payment_receipts_org_seq_unique" UNIQUE("organization_id","sequence_number"),
	CONSTRAINT "payment_receipts_org_idempotency_unique" UNIQUE("organization_id","idempotency_key"),
	CONSTRAINT "payment_receipts_total_positive_check" CHECK ("payment_receipts"."total_amount" > 0),
	CONSTRAINT "payment_receipts_seq_positive_check" CHECK ("payment_receipts"."sequence_number" >= 1),
	CONSTRAINT "payment_receipts_currency_check" CHECK ("payment_receipts"."currency" IN ('PEN', 'USD')),
	CONSTRAINT "payment_receipts_at_most_one_doc_check" CHECK (NOT ("payment_receipts"."sale_id" IS NOT NULL AND "payment_receipts"."purchase_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "receipt_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_sale_id_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_purchase_id_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."purchases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_receipts_org_sale_idx" ON "payment_receipts" USING btree ("organization_id","sale_id");--> statement-breakpoint
CREATE INDEX "payment_receipts_org_purchase_idx" ON "payment_receipts" USING btree ("organization_id","purchase_id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_receipt_id_payment_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."payment_receipts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payments_org_receipt_idx" ON "payments" USING btree ("organization_id","receipt_id");--> statement-breakpoint
ALTER TABLE "payment_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payment_receipts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "payment_receipts_org_isolation" ON "payment_receipts"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_payment_receipt_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.receipt_number IS DISTINCT FROM OLD.receipt_number
     OR NEW.sequence_number IS DISTINCT FROM OLD.sequence_number
     OR NEW.direction IS DISTINCT FROM OLD.direction
     OR NEW.sale_id IS DISTINCT FROM OLD.sale_id
     OR NEW.purchase_id IS DISTINCT FROM OLD.purchase_id
     OR NEW.payment_date IS DISTINCT FROM OLD.payment_date
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
     OR NEW.snapshot_json IS DISTINCT FROM OLD.snapshot_json
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'payment_receipts rows are immutable; only status, voided_at and voided_reason may transition from issued to voided'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'voided' AND NEW.status <> 'voided' THEN
    RAISE EXCEPTION 'voided payment_receipts cannot transition back to issued'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER trg_payment_receipts_immutability
  BEFORE UPDATE ON "payment_receipts"
  FOR EACH ROW
  EXECUTE FUNCTION guard_payment_receipt_immutability();--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_payment_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.direction IS DISTINCT FROM OLD.direction
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.sale_id IS DISTINCT FROM OLD.sale_id
     OR NEW.purchase_id IS DISTINCT FROM OLD.purchase_id
     OR NEW.receipt_id IS DISTINCT FROM OLD.receipt_id
     OR NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.method IS DISTINCT FROM OLD.method
     OR NEW.reference_number IS DISTINCT FROM OLD.reference_number
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.exchange_rate IS DISTINCT FROM OLD.exchange_rate
     OR NEW.payment_date IS DISTINCT FROM OLD.payment_date
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.note IS DISTINCT FROM OLD.note
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'payments rows are immutable; only status may transition from settled to reversed'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'reversed' AND NEW.status <> 'reversed' THEN
    RAISE EXCEPTION 'reversed payments cannot transition back to settled'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    REVOKE ALL ON TABLE "payment_receipts" FROM app_user;
    GRANT SELECT, INSERT, UPDATE ON TABLE "payment_receipts" TO app_user;
  END IF;
END
$$;