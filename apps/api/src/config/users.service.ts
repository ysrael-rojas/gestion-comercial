import { type AppRole, encodeMemberRole, parseMemberRole } from '@gestion-comercial/auth';
import type {
  CreateOrganizationUserBody,
  ListOrganizationUsersResponse,
  OrganizationUser,
  UpdateOrganizationUserBody,
} from '@gestion-comercial/contract';
import { member, session, user, withOrganization } from '@gestion-comercial/db';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthService } from '@thallesp/nestjs-better-auth';
import { and, asc, eq } from 'drizzle-orm';
import type { BetterAuthInstance } from '../auth/better-auth.config.js';
import type { TenantContext } from '../auth/tenant-context.js';
import { DatabaseService } from '../db/database.service.js';
import { ConfigAuditLogService } from './config.audit-log.service.js';

const ROLE_LABELS_ES: Record<AppRole, string> = {
  admin: 'Administrador',
  cashier: 'Cajero',
  seller: 'Vendedor',
  accountant: 'Contador',
};

@Injectable()
export class UsersConfigService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ConfigAuditLogService) private readonly auditLog: ConfigAuditLogService,
    @Inject(AuthService) private readonly authService: AuthService<BetterAuthInstance>,
  ) {}

  async listUsers(tenant: TenantContext): Promise<ListOrganizationUsersResponse> {
    const rows = await this.database.db
      .select({
        memberId: member.id,
        userId: user.id,
        name: user.name,
        email: user.email,
        rawRole: member.role,
        createdAt: member.createdAt,
      })
      .from(member)
      .innerJoin(user, eq(member.userId, user.id))
      .where(eq(member.organizationId, tenant.authOrganizationId))
      .orderBy(asc(member.createdAt), asc(user.name));

    return {
      items: rows.map((row) => mapMemberToOrganizationUser(row, tenant.userId)),
      canManage: tenant.ability.can('update', 'User'),
    };
  }

  async createUser(
    tenant: TenantContext,
    body: CreateOrganizationUserBody,
  ): Promise<OrganizationUser> {
    const normalizedEmail = body.email.trim().toLowerCase();
    const normalizedName = body.name.trim();

    const [existingUser] = await this.database.db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, normalizedEmail))
      .limit(1);

    if (existingUser) {
      const [existingMembership] = await this.database.db
        .select({ id: member.id })
        .from(member)
        .where(
          and(
            eq(member.organizationId, tenant.authOrganizationId),
            eq(member.userId, existingUser.id),
          ),
        )
        .limit(1);

      if (existingMembership) {
        throw new ConflictException('Ya existe un usuario con ese correo dentro de tu empresa.');
      }
      throw new ConflictException(
        'Ese correo ya está registrado en el sistema. Usa otro correo para este usuario.',
      );
    }

    let createdUserId: string | null = null;
    let createdUserName = normalizedName;
    let createdUserEmail = normalizedEmail;

    try {
      const created = await this.authService.api.signUpEmail({
        body: {
          name: normalizedName,
          email: normalizedEmail,
          password: body.password,
        },
      });
      if (!created?.user?.id) {
        throw new BadRequestException('No pudimos crear la cuenta del usuario.');
      }
      createdUserId = created.user.id;
      createdUserName = created.user.name;
      createdUserEmail = created.user.email;
    } catch (error) {
      if (error instanceof ConflictException || error instanceof BadRequestException) {
        throw error;
      }
      const message =
        error instanceof Error && error.message.toLowerCase().includes('exist')
          ? 'Ese correo ya está registrado en el sistema. Usa otro correo para este usuario.'
          : 'No pudimos crear la cuenta del usuario. Revisa los datos e inténtalo de nuevo.';
      throw new ConflictException(message);
    }

    // Revocar cualquier sesión automática generada durante signUpEmail
    await this.database.db.delete(session).where(eq(session.userId, createdUserId));

    const now = new Date();
    const insertedMember = await withOrganization(
      this.database.db,
      tenant.organizationId,
      async (tx) => {
        const [newMember] = await tx
          .insert(member)
          .values({
            organizationId: tenant.authOrganizationId,
            userId: createdUserId,
            role: body.role,
            createdAt: now,
          })
          .returning();

        if (!newMember) {
          throw new Error('Failed to insert organization member');
        }

        await this.auditLog.record(tx, {
          organizationId: tenant.organizationId,
          entityType: 'user_membership',
          entityId: newMember.id,
          action: 'create',
          changes: {
            after: {
              name: createdUserName,
              email: createdUserEmail,
              role: body.role,
              isActive: true,
            },
          },
          reason: `Alta de usuario (${ROLE_LABELS_ES[body.role]})`,
          changedBy: tenant.userId,
        });

        return newMember;
      },
    );

    return mapMemberToOrganizationUser(
      {
        memberId: insertedMember.id,
        userId: createdUserId,
        name: createdUserName,
        email: createdUserEmail,
        rawRole: insertedMember.role,
        createdAt: insertedMember.createdAt,
      },
      tenant.userId,
    );
  }

  async updateUser(
    tenant: TenantContext,
    memberId: string,
    body: UpdateOrganizationUserBody,
  ): Promise<OrganizationUser> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const [row] = await tx
        .select({
          memberId: member.id,
          userId: user.id,
          name: user.name,
          email: user.email,
          rawRole: member.role,
          createdAt: member.createdAt,
        })
        .from(member)
        .innerJoin(user, eq(member.userId, user.id))
        .where(and(eq(member.id, memberId), eq(member.organizationId, tenant.authOrganizationId)))
        .limit(1);

      if (!row) {
        throw new NotFoundException('No encontramos ese usuario dentro de tu empresa.');
      }

      const current = parseMemberRole(row.rawRole);
      const nextRole = body.role ?? current.role;
      const nextIsActive = body.isActive ?? current.isActive;

      if (row.userId === tenant.userId) {
        if (!nextIsActive) {
          throw new BadRequestException('No puedes desactivar tu propia cuenta.');
        }
        if (nextRole !== 'admin') {
          throw new BadRequestException(
            'No puedes quitar el perfil de Administrador a tu propia cuenta.',
          );
        }
      }

      const wasActiveAdmin = current.isActive && current.role === 'admin';
      const willRemainActiveAdmin = nextIsActive && nextRole === 'admin';
      if (wasActiveAdmin && !willRemainActiveAdmin) {
        const allMembers = await tx
          .select({ id: member.id, role: member.role })
          .from(member)
          .where(eq(member.organizationId, tenant.authOrganizationId));
        const otherActiveAdmins = allMembers.filter((m) => {
          if (m.id === row.memberId) return false;
          const parsed = parseMemberRole(m.role);
          return parsed.isActive && parsed.role === 'admin';
        });
        if (otherActiveAdmins.length === 0) {
          throw new BadRequestException(
            'Debe quedar al menos un Administrador activo en la empresa.',
          );
        }
      }

      const nextRawRole = encodeMemberRole(nextRole, nextIsActive, current.isOwner);
      if (nextRawRole === row.rawRole) {
        return mapMemberToOrganizationUser(row, tenant.userId);
      }

      const [updatedMember] = await tx
        .update(member)
        .set({ role: nextRawRole })
        .where(
          and(eq(member.id, row.memberId), eq(member.organizationId, tenant.authOrganizationId)),
        )
        .returning();

      if (!updatedMember) {
        throw new NotFoundException('No pudimos actualizar el acceso del usuario.');
      }

      if (!nextIsActive) {
        await tx.delete(session).where(eq(session.userId, row.userId));
      }

      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      if (current.role !== nextRole) {
        before.role = current.role;
        after.role = nextRole;
      }
      if (current.isActive !== nextIsActive) {
        before.isActive = current.isActive;
        after.isActive = nextIsActive;
      }

      await this.auditLog.record(tx, {
        organizationId: tenant.organizationId,
        entityType: 'user_membership',
        entityId: row.memberId,
        action: 'update',
        changes: {
          before,
          after,
          userName: row.name,
        },
        reason:
          body.reason?.trim() ||
          (current.isActive !== nextIsActive
            ? nextIsActive
              ? 'Acceso reactivado'
              : 'Acceso desactivado'
            : `Cambio de perfil a ${ROLE_LABELS_ES[nextRole]}`),
        changedBy: tenant.userId,
      });

      return mapMemberToOrganizationUser(
        {
          ...row,
          rawRole: updatedMember.role,
        },
        tenant.userId,
      );
    });
  }
}

function mapMemberToOrganizationUser(
  row: {
    memberId: string;
    userId: string;
    name: string;
    email: string;
    rawRole: string;
    createdAt: Date;
  },
  currentUserId: string,
): OrganizationUser {
  const parsed = parseMemberRole(row.rawRole);
  return {
    id: row.memberId,
    userId: row.userId,
    name: row.name,
    email: row.email,
    role: parsed.role,
    roleLabel: ROLE_LABELS_ES[parsed.role],
    isActive: parsed.isActive,
    isOwner: parsed.isOwner,
    isCurrentUser: row.userId === currentUserId,
    createdAt: row.createdAt.toISOString(),
  };
}
