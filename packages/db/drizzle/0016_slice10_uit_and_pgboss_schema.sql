ALTER TYPE "public"."legal_threshold_kind" ADD VALUE IF NOT EXISTS 'uit';--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS "pgboss";--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    ALTER SCHEMA "pgboss" OWNER TO app_user;
    GRANT USAGE, CREATE ON SCHEMA "pgboss" TO app_user;
    GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA "pgboss" TO app_user;
    GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA "pgboss" TO app_user;
  END IF;
END
$$;
