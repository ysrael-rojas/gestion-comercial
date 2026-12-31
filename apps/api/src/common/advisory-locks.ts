import type { OrganizationTx } from '@gestion-comercial/db';
import { sql } from 'drizzle-orm';

/**
 * Namespaces de advisory locks transaccionales por dominio para evitar serializar
 * toda la operación financiera de la empresa bajo un único lock global.
 */
export const ADVISORY_LOCK_DOMAIN = {
  SALES_SEQUENCE: 4101,
  PURCHASES: 4102,
  PAYMENTS_OBLIGATIONS: 4103,
  RECEIPT_SEQUENCE: 4104,
} as const;

export type AdvisoryLockDomain = (typeof ADVISORY_LOCK_DOMAIN)[keyof typeof ADVISORY_LOCK_DOMAIN];

/**
 * Adquiere un lock transaccional por `(organization_id, domain)`.
 * Se libera automáticamente al hacer COMMIT o ROLLBACK.
 */
export async function acquireDomainLock(
  tx: OrganizationTx,
  organizationId: string,
  domain: AdvisoryLockDomain,
): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${organizationId}, ${domain}))`,
  );
}
