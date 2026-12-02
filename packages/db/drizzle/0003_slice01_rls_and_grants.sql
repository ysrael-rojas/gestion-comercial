-- Activar y forzar Row Level Security en las tablas multi-tenant del Slice 01
ALTER TABLE "voucher_series" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "voucher_series" FORCE ROW LEVEL SECURITY;

CREATE POLICY "voucher_series_org_isolation" ON "voucher_series"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

ALTER TABLE "config_audit_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "config_audit_log" FORCE ROW LEVEL SECURITY;

CREATE POLICY "config_audit_log_org_isolation" ON "config_audit_log"
  USING ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("organization_id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- Permisos para el rol runtime app_user (NOBYPASSRLS)
-- config_audit_log es append-only: app_user solo tiene SELECT e INSERT.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "voucher_series" TO app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "tax_rates" TO app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "legal_thresholds" TO app_user;
    REVOKE ALL ON TABLE "config_audit_log" FROM app_user;
    GRANT SELECT, INSERT ON TABLE "config_audit_log" TO app_user;
  END IF;
END
$$;
