-- Activar y forzar Row Level Security en las 4 tablas de pagos
ALTER TABLE "payment_method_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_method_configs" FORCE ROW LEVEL SECURITY;

CREATE POLICY "payment_method_configs_org_isolation" ON "payment_method_configs"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "payment_obligations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_obligations" FORCE ROW LEVEL SECURITY;

CREATE POLICY "payment_obligations_org_isolation" ON "payment_obligations"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payments" FORCE ROW LEVEL SECURITY;

CREATE POLICY "payments_org_isolation" ON "payments"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "payment_allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_allocations" FORCE ROW LEVEL SECURITY;

CREATE POLICY "payment_allocations_org_isolation" ON "payment_allocations"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- Triggers de invariantes de suma en payment_allocations:
-- 1) SUM(allocated_amount) por payment_id <= payments.amount
-- 2) SUM(allocated_amount) por obligation_id (de pagos settled) <= payment_obligations.expected_amount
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

  IF (v_payment.sale_id IS DISTINCT FROM v_obligation.sale_id)
     OR (v_payment.purchase_id IS DISTINCT FROM v_obligation.purchase_id) THEN
    RAISE EXCEPTION 'payment_allocations: payment and obligation must belong to the same document'
      USING ERRCODE = '23514';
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

CREATE TRIGGER trg_payment_allocations_invariants
  BEFORE INSERT OR UPDATE ON "payment_allocations"
  FOR EACH ROW
  EXECUTE FUNCTION check_payment_allocation_invariants();

-- Trigger de inmutabilidad en payments: solo se permite settled -> reversed.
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
$$;

CREATE TRIGGER trg_payments_immutability
  BEFORE UPDATE ON "payments"
  FOR EACH ROW
  EXECUTE FUNCTION guard_payment_immutability();

-- Permisos para el rol runtime app_user (NOBYPASSRLS)
-- Sin DELETE físico en tablas financieras; payment_allocations es append-only.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    REVOKE ALL ON TABLE "payment_method_configs" FROM app_user;
    GRANT SELECT, INSERT, UPDATE ON TABLE "payment_method_configs" TO app_user;

    REVOKE ALL ON TABLE "payment_obligations" FROM app_user;
    GRANT SELECT, INSERT, UPDATE ON TABLE "payment_obligations" TO app_user;

    REVOKE ALL ON TABLE "payments" FROM app_user;
    GRANT SELECT, INSERT, UPDATE ON TABLE "payments" TO app_user;

    REVOKE ALL ON TABLE "payment_allocations" FROM app_user;
    GRANT SELECT, INSERT ON TABLE "payment_allocations" TO app_user;
  END IF;
END
$$;
