CREATE INDEX IF NOT EXISTS "ledger_entries_org_occurred_at_idx" ON "ledger_entries" USING btree ("organization_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ledger_entries_org_source_payment_idx" ON "ledger_entries" USING btree ("organization_id","source_payment_id") WHERE "ledger_entries"."source_payment_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ledger_entries_org_source_cash_session_idx" ON "ledger_entries" USING btree ("organization_id","source_cash_session_id") WHERE "ledger_entries"."source_cash_session_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ledger_entries_org_source_adjustment_idx" ON "ledger_entries" USING btree ("organization_id","source_adjustment_id") WHERE "ledger_entries"."source_adjustment_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_org_counterparty_idx" ON "sales" USING btree ("organization_id","counterparty_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_org_status_issue_date_idx" ON "sales" USING btree ("organization_id","status","issue_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_org_created_by_issue_date_idx" ON "sales" USING btree ("organization_id","created_by","issue_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "purchases_org_status_issue_date_idx" ON "purchases" USING btree ("organization_id","status","issue_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payments_org_account_date_idx" ON "payments" USING btree ("organization_id","account_id","payment_date" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payments_org_created_at_idx" ON "payments" USING btree ("organization_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payment_obligations_org_kind_status_due_idx" ON "payment_obligations" USING btree ("organization_id","kind","status","due_date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payment_receipts_org_created_at_idx" ON "payment_receipts" USING btree ("organization_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payment_receipts_org_dir_status_date_idx" ON "payment_receipts" USING btree ("organization_id","direction","status","payment_date" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "member_org_user_unique" ON "member" USING btree ("organization_id","user_id");--> statement-breakpoint
DROP INDEX IF EXISTS "cash_adjustments_org_session_idx";--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_discount_rate_series_check" CHECK ("sales"."discount_amount" <= "sales"."subtotal" AND "sales"."igv_rate" >= 0 AND "sales"."igv_rate" < 1 AND (("sales"."series" IS NULL) = ("sales"."correlativo" IS NULL)));--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_discount_rates_check" CHECK ("purchases"."discount_amount" <= "purchases"."subtotal" AND "purchases"."igv_rate" >= 0 AND "purchases"."igv_rate" < 1 AND ("purchases"."detraccion_rate" IS NULL OR ("purchases"."detraccion_rate" >= 0 AND "purchases"."detraccion_rate" < 1)) AND "purchases"."detraccion_amount" <= "purchases"."total");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_direction_kind_consistent_check" CHECK (("payments"."direction" = 'in' AND "payments"."kind" = 'sale' AND "payments"."purchase_id" IS NULL) OR ("payments"."direction" = 'out' AND "payments"."kind" = 'purchase' AND "payments"."sale_id" IS NULL));--> statement-breakpoint
ALTER TABLE "payment_obligations" ADD CONSTRAINT "payment_obligations_kind_doc_consistent_check" CHECK (("payment_obligations"."kind" = 'receivable' AND "payment_obligations"."sale_id" IS NOT NULL AND "payment_obligations"."purchase_id" IS NULL) OR ("payment_obligations"."kind" = 'payable' AND "payment_obligations"."purchase_id" IS NOT NULL AND "payment_obligations"."sale_id" IS NULL));--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_voided_and_ref_check" CHECK (("payment_receipts"."status" <> 'voided' OR "payment_receipts"."voided_at" IS NOT NULL) AND ("payment_receipts"."sale_id" IS NOT NULL OR "payment_receipts"."purchase_id" IS NOT NULL OR "payment_receipts"."counterparty_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "cash_sessions" ADD CONSTRAINT "cash_sessions_counted_difference_check" CHECK ("cash_sessions"."status" = 'open' OR ("cash_sessions"."counted_amount" >= 0 AND "cash_sessions"."difference_amount" = "cash_sessions"."counted_amount" - "cash_sessions"."expected_amount"));--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_append_only_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only; % is forbidden', TG_TABLE_NAME, TG_OP
    USING ERRCODE = '23514';
END;
$$;--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_ledger_entries_append_only" ON "ledger_entries";--> statement-breakpoint
CREATE TRIGGER "trg_ledger_entries_append_only"
  BEFORE UPDATE OR DELETE ON "ledger_entries"
  FOR EACH ROW
  EXECUTE FUNCTION guard_append_only_row();--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_config_audit_log_append_only" ON "config_audit_log";--> statement-breakpoint
CREATE TRIGGER "trg_config_audit_log_append_only"
  BEFORE UPDATE OR DELETE ON "config_audit_log"
  FOR EACH ROW
  EXECUTE FUNCTION guard_append_only_row();--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_payment_allocations_append_only" ON "payment_allocations";--> statement-breakpoint
CREATE TRIGGER "trg_payment_allocations_append_only"
  BEFORE UPDATE OR DELETE ON "payment_allocations"
  FOR EACH ROW
  EXECUTE FUNCTION guard_append_only_row();--> statement-breakpoint
DROP TRIGGER IF EXISTS "trg_cash_adjustments_append_only" ON "cash_adjustments";--> statement-breakpoint
CREATE TRIGGER "trg_cash_adjustments_append_only"
  BEFORE UPDATE OR DELETE ON "cash_adjustments"
  FOR EACH ROW
  EXECUTE FUNCTION guard_append_only_row();--> statement-breakpoint
CREATE OR REPLACE FUNCTION guard_payment_receipt_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.receipt_number IS DISTINCT FROM OLD.receipt_number
     OR NEW.sequence_number IS DISTINCT FROM OLD.sequence_number
     OR NEW.direction IS DISTINCT FROM OLD.direction
     OR NEW.sale_id IS DISTINCT FROM OLD.sale_id
     OR NEW.purchase_id IS DISTINCT FROM OLD.purchase_id
     OR NEW.counterparty_id IS DISTINCT FROM OLD.counterparty_id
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

  IF OLD.status = 'voided' AND (
       NEW.status <> 'voided'
       OR NEW.voided_at IS DISTINCT FROM OLD.voided_at
       OR NEW.voided_reason IS DISTINCT FROM OLD.voided_reason
     ) THEN
    RAISE EXCEPTION 'voided payment_receipts are fully immutable'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'issued' AND (
       NEW.voided_at IS DISTINCT FROM OLD.voided_at
       OR NEW.voided_reason IS DISTINCT FROM OLD.voided_reason
     ) THEN
    RAISE EXCEPTION 'voided_at and voided_reason can only be set when transitioning to voided'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    REVOKE DELETE ON TABLE "voucher_series" FROM app_user;
    IF to_regprocedure('public.resolve_organization_id(uuid)') IS NOT NULL THEN
      REVOKE EXECUTE ON FUNCTION public.resolve_organization_id(uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.resolve_organization_id(uuid) TO app_user;
    END IF;
  ELSIF to_regprocedure('public.resolve_organization_id(uuid)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.resolve_organization_id(uuid) FROM PUBLIC;
  END IF;
END
$$;
