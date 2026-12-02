export const APP_ROLES = ['admin', 'cashier', 'seller', 'accountant'] as const;

export type AppRole = (typeof APP_ROLES)[number];

export function isAppRole(value: unknown): value is AppRole {
  return typeof value === 'string' && (APP_ROLES as readonly string[]).includes(value);
}

/**
 * Mapea el rol de membresía guardado en Better Auth al perfil de negocio.
 * El primer usuario creado como 'owner' en Better Auth corresponde a 'admin'.
 */
export function mapMemberRoleToAppRole(memberRole: string | null | undefined): AppRole {
  if (!memberRole) return 'seller';
  const normalized = memberRole.trim().toLowerCase();
  if (normalized === 'owner' || normalized === 'admin') return 'admin';
  if (normalized === 'cashier') return 'cashier';
  if (normalized === 'accountant') return 'accountant';
  return 'seller';
}
