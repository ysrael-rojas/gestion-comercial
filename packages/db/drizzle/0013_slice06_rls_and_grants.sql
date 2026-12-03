-- Activar y forzar Row Level Security en cash_sessions y cash_adjustments
ALTER TABLE "cash_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cash_sessions" FORCE ROW LEVEL SECURITY;

CREATE POLICY "cash_sessions_org_isolation" ON "cash_sessions"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "cash_adjustments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cash_adjustments" FORCE ROW LEVEL SECURITY;

CREATE POLICY "cash_adjustments_org_isolation" ON "cash_adjustments"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- Trigger de inmutabilidad en cash_sessions:
-- 1) No se permite modificar una sesión ya cerrada (status = 'closed').
-- 2) Mientras está abierta, nunca se pueden alterar los datos de apertura/identidad.
CREATE OR REPLACE FUNCTION guard_cash_session_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'closed cash_sessions rows are immutable'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.opened_at IS DISTINCT FROM OLD.opened_at
     OR NEW.opened_by IS DISTINCT FROM OLD.opened_by
     OR NEW.opening_amount IS DISTINCT FROM OLD.opening_amount
     OR NEW.open_idempotency_key IS DISTINCT FROM OLD.open_idempotency_key
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'cash_sessions identity and opening fields are immutable'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_cash_sessions_immutability
  BEFORE UPDATE ON "cash_sessions"
  FOR EACH ROW
  EXECUTE FUNCTION guard_cash_session_immutability();

-- Permisos para el rol runtime app_user (NOBYPASSRLS)
-- Sin DELETE físico; cash_adjustments es append-only.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    REVOKE ALL ON TABLE "cash_sessions" FROM app_user;
    GRANT SELECT, INSERT, UPDATE ON TABLE "cash_sessions" TO app_user;

    REVOKE ALL ON TABLE "cash_adjustments" FROM app_user;
    GRANT SELECT, INSERT ON TABLE "cash_adjustments" TO app_user;
  END IF;
END
$$;
