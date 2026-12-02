-- Activar y forzar Row Level Security en counterparties
ALTER TABLE "counterparties" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "counterparties" FORCE ROW LEVEL SECURITY;

CREATE POLICY "counterparties_org_isolation" ON "counterparties"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- Permisos para el rol runtime app_user (NOBYPASSRLS)
-- Sin DELETE físico: baja lógica mediante is_active = false.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    REVOKE ALL ON TABLE "counterparties" FROM app_user;
    GRANT SELECT, INSERT, UPDATE ON TABLE "counterparties" TO app_user;
  END IF;
END
$$;
