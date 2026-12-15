ALTER TABLE "payments" DROP CONSTRAINT "payments_exactly_one_doc_check";--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD COLUMN "counterparty_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "counterparty_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_receipts" ADD CONSTRAINT "payment_receipts_counterparty_id_counterparties_id_fk" FOREIGN KEY ("counterparty_id") REFERENCES "public"."counterparties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_counterparty_id_counterparties_id_fk" FOREIGN KEY ("counterparty_id") REFERENCES "public"."counterparties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_receipts_org_counterparty_idx" ON "payment_receipts" USING btree ("organization_id","counterparty_id");--> statement-breakpoint
CREATE INDEX "payments_org_counterparty_idx" ON "payments" USING btree ("organization_id","counterparty_id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_at_most_one_doc_check" CHECK (NOT ("payments"."sale_id" IS NOT NULL AND "payments"."purchase_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_doc_or_counterparty_check" CHECK ("payments"."sale_id" IS NOT NULL OR "payments"."purchase_id" IS NOT NULL OR "payments"."counterparty_id" IS NOT NULL);--> statement-breakpoint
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

  IF OLD.status = 'voided' AND NEW.status <> 'voided' THEN
    RAISE EXCEPTION 'voided payment_receipts cannot transition back to issued'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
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
     OR NEW.counterparty_id IS DISTINCT FROM OLD.counterparty_id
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
CREATE OR REPLACE FUNCTION check_payment_allocation_invariants()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_payment payments%ROWTYPE;
  v_obligation payment_obligations%ROWTYPE;
  v_payment_total numeric(16,2);
  v_obligation_total numeric(16,2);
BEGIN
  SELECT * INTO v_payment
  FROM payments
  WHERE id = NEW.payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment_allocations: payment_id % does not exist', NEW.payment_id
      USING ERRCODE = '23503';
  END IF;

  SELECT * INTO v_obligation
  FROM payment_obligations
  WHERE id = NEW.obligation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment_allocations: obligation_id % does not exist', NEW.obligation_id
      USING ERRCODE = '23503';
  END IF;

  IF v_payment.organization_id <> NEW.organization_id OR v_obligation.organization_id <> NEW.organization_id THEN
    RAISE EXCEPTION 'payment_allocations: organization_id mismatch'
      USING ERRCODE = '23514';
  END IF;

  IF v_payment.status <> 'settled' THEN
    RAISE EXCEPTION 'payment_allocations: cannot allocate a reversed payment (%).', NEW.payment_id
      USING ERRCODE = '23514';
  END IF;

  IF v_payment.sale_id IS NOT NULL OR v_payment.purchase_id IS NOT NULL THEN
    IF (v_payment.sale_id IS DISTINCT FROM v_obligation.sale_id)
       OR (v_payment.purchase_id IS DISTINCT FROM v_obligation.purchase_id) THEN
      RAISE EXCEPTION 'payment_allocations: payment and obligation must belong to the same document'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    IF v_payment.counterparty_id IS NULL THEN
      RAISE EXCEPTION 'payment_allocations: batch payment requires counterparty_id'
        USING ERRCODE = '23514';
    END IF;

    IF v_payment.direction = 'in' AND v_payment.kind = 'sale' THEN
      IF v_obligation.kind <> 'receivable' OR v_obligation.sale_id IS NULL THEN
        RAISE EXCEPTION 'payment_allocations: receivable batch payment must allocate to sale obligations'
          USING ERRCODE = '23514';
      END IF;
      PERFORM 1
      FROM sales s
      WHERE s.id = v_obligation.sale_id
        AND s.organization_id = NEW.organization_id
        AND s.counterparty_id = v_payment.counterparty_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'payment_allocations: batch payment counterparty mismatch with sale obligation'
          USING ERRCODE = '23514';
      END IF;
    ELSIF v_payment.direction = 'out' AND v_payment.kind = 'purchase' THEN
      IF v_obligation.kind <> 'payable' OR v_obligation.purchase_id IS NULL THEN
        RAISE EXCEPTION 'payment_allocations: payable batch payment must allocate to purchase obligations'
          USING ERRCODE = '23514';
      END IF;
      PERFORM 1
      FROM purchases p
      WHERE p.id = v_obligation.purchase_id
        AND p.organization_id = NEW.organization_id
        AND p.supplier_id = v_payment.counterparty_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'payment_allocations: batch payment counterparty mismatch with purchase obligation'
          USING ERRCODE = '23514';
      END IF;
    ELSE
      RAISE EXCEPTION 'payment_allocations: invalid batch payment direction/kind combination'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT COALESCE(SUM(pa.allocated_amount), 0)::numeric(16,2)
    INTO v_payment_total
  FROM payment_allocations pa
  WHERE pa.payment_id = NEW.payment_id
    AND (TG_OP <> 'UPDATE' OR pa.id <> OLD.id);

  IF (v_payment_total + NEW.allocated_amount) > v_payment.amount THEN
    RAISE EXCEPTION 'payment_allocations exceed payment amount (% + % > %)',
      v_payment_total, NEW.allocated_amount, v_payment.amount
      USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM(pa.allocated_amount), 0)::numeric(16,2)
    INTO v_obligation_total
  FROM payment_allocations pa
  INNER JOIN payments p ON p.id = pa.payment_id
  WHERE pa.obligation_id = NEW.obligation_id
    AND p.status = 'settled'
    AND (TG_OP <> 'UPDATE' OR pa.id <> OLD.id);

  IF (v_obligation_total + NEW.allocated_amount) > v_obligation.expected_amount THEN
    RAISE EXCEPTION 'payment_allocations exceed obligation expected_amount (% + % > %)',
      v_obligation_total, NEW.allocated_amount, v_obligation.expected_amount
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;