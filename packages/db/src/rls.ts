import { sql } from 'drizzle-orm';
import type { AppDatabase } from './client.js';

export type OrganizationTx = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ejecuta una transacción fijando `app.organization_id` mediante `SET LOCAL`
 * para activar el aislamiento por Row Level Security dentro de la sesión Postgres.
 */
export async function withOrganization<T>(
  db: AppDatabase,
  organizationId: string,
  fn: (tx: OrganizationTx) => Promise<T>,
): Promise<T> {
  if (!UUID_REGEX.test(organizationId)) {
    throw new Error(`Invalid organizationId UUID: ${organizationId}`);
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.organization_id', ${organizationId}, true)`);
    return fn(tx);
  });
}

/**
 * Resuelve el `organizations.id` de negocio a partir de `organization.id` (Better Auth)
 * usando la función SECURITY DEFINER `resolve_organization_id`, sin exponer otras empresas.
 */
export async function resolveOrganizationId(
  db: AppDatabase,
  authOrganizationId: string,
): Promise<string | null> {
  if (!UUID_REGEX.test(authOrganizationId)) {
    return null;
  }

  const result = await db.execute<{ id: string | null }>(
    sql`SELECT resolve_organization_id(${authOrganizationId}::uuid) AS id`,
  );

  const row = result.rows[0];
  return row?.id ?? null;
}
