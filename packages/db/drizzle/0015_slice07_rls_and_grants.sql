-- Activar y forzar Row Level Security en purchases
ALTER TABLE "purchases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchases" FORCE ROW LEVEL SECURITY;

CREATE POLICY "purchases_org_isolation" ON "purchases"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- Permisos para el rol runtime app_user (NOBYPASSRLS)
-- Sin DELETE físico: las anulaciones cambian status = 'voided'.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    REVOKE ALL ON TABLE "purchases" FROM app_user;
    GRANT SELECT, INSERT, UPDATE ON TABLE "purchases" TO app_user;
  END IF;
END
$$;
