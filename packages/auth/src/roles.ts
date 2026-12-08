export const APP_ROLES = ['admin', 'cashier', 'seller', 'accountant'] as const;

export type AppRole = (typeof APP_ROLES)[number];

export const DISABLED_MEMBER_ROLE_PREFIX = 'disabled:';

export interface ParsedMemberRole {
  role: AppRole;
  isActive: boolean;
  isOwner: boolean;
}

export function isAppRole(value: unknown): value is AppRole {
  return typeof value === 'string' && (APP_ROLES as readonly string[]).includes(value);
}

export function isDisabledMemberRole(memberRole: string | null | undefined): boolean {
  if (!memberRole) return false;
  const normalized = memberRole.trim().toLowerCase();
  return normalized === 'disabled' || normalized.startsWith(DISABLED_MEMBER_ROLE_PREFIX);
}

/**
 * Mapea el rol de membresía guardado en Better Auth al perfil de negocio.
 * El primer usuario creado como 'owner' en Better Auth corresponde a 'admin'.
 */
export function mapMemberRoleToAppRole(memberRole: string | null | undefined): AppRole {
  if (!memberRole) return 'seller';
  const raw = memberRole.trim().toLowerCase();
  const normalized = raw.startsWith(DISABLED_MEMBER_ROLE_PREFIX)
    ? raw.slice(DISABLED_MEMBER_ROLE_PREFIX.length)
    : raw;
  if (normalized === 'owner' || normalized === 'admin') return 'admin';
  if (normalized === 'cashier') return 'cashier';
  if (normalized === 'accountant') return 'accountant';
  return 'seller';
}

export function parseMemberRole(memberRole: string | null | undefined): ParsedMemberRole {
  if (!memberRole) {
    return { role: 'seller', isActive: true, isOwner: false };
  }
  const normalized = memberRole.trim().toLowerCase();
  if (isDisabledMemberRole(normalized)) {
    const inner = normalized.startsWith(DISABLED_MEMBER_ROLE_PREFIX)
      ? normalized.slice(DISABLED_MEMBER_ROLE_PREFIX.length)
      : '';
    return {
      role: mapMemberRoleToAppRole(inner),
      isActive: false,
      isOwner: inner === 'owner',
    };
  }
  return {
    role: mapMemberRoleToAppRole(normalized),
    isActive: true,
    isOwner: normalized === 'owner',
  };
}

export function encodeMemberRole(role: AppRole, isActive: boolean, preserveOwner = false): string {
  const baseRole = preserveOwner && role === 'admin' ? 'owner' : role;
  return isActive ? baseRole : `${DISABLED_MEMBER_ROLE_PREFIX}${baseRole}`;
}
