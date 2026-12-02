-- Activar y forzar Row Level Security en organizations
ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organizations" FORCE ROW LEVEL SECURITY;

CREATE POLICY "organizations_org_isolation" ON "organizations"
  USING ("id" = NULLIF(current_setting('app.organization_id', true), '')::uuid)
  WITH CHECK ("id" = NULLIF(current_setting('app.organization_id', true), '')::uuid);

-- Función SECURITY DEFINER para resolver organizations.id a partir de organization.id (Better Auth)
-- sin exponer la tabla organizations sin filtro al rol app_user.
CREATE OR REPLACE FUNCTION resolve_organization_id(p_auth_org_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id
  FROM organizations
  WHERE auth_organization_id = p_auth_org_id
    AND is_active = true
  LIMIT 1;
$$;

-- Permisos para el rol runtime app_user (NOBYPASSRLS)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT USAGE ON SCHEMA public TO app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
    GRANT EXECUTE ON FUNCTION resolve_organization_id(uuid) TO app_user;
  END IF;
END
$$;
