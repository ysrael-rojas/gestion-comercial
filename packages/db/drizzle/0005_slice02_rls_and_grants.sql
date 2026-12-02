-- Activar y forzar Row Level Security en accounts y ledger_entries
ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounts" FORCE ROW LEVEL SECURITY;

CREATE POLICY "accounts_org_isolation" ON "accounts"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "ledger_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_entries" FORCE ROW LEVEL SECURITY;

CREATE POLICY "ledger_entries_org_isolation" ON "ledger_entries"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- Permisos para el rol runtime app_user (NOBYPASSRLS)
-- ledger_entries es estrictamente append-only: app_user solo tiene SELECT e INSERT.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "accounts" TO app_user;
    REVOKE ALL ON TABLE "ledger_entries" FROM app_user;
    GRANT SELECT, INSERT ON TABLE "ledger_entries" TO app_user;
  END IF;
END
$$;
