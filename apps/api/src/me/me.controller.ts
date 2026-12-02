import { mapMemberRoleToAppRole } from '@gestion-comercial/auth';
import type { MeResponse } from '@gestion-comercial/contract';
import {
  member,
  organizations,
  resolveOrganizationId,
  withOrganization,
} from '@gestion-comercial/db';
import { Controller, ForbiddenException, Get, Inject } from '@nestjs/common';
import { Session, type UserSession } from '@thallesp/nestjs-better-auth';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../db/database.service.js';

@Controller('me')
export class MeController {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  @Get()
  async getMe(@Session() userSession: UserSession): Promise<MeResponse> {
    const userId = userSession.user.id;
    let authOrgId = userSession.session.activeOrganizationId ?? null;
    let memberRole: string | null = null;

    if (authOrgId) {
      const [membership] = await this.database.db
        .select({ role: member.role })
        .from(member)
        .where(and(eq(member.userId, userId), eq(member.organizationId, authOrgId)))
        .limit(1);

      if (!membership) {
        throw new ForbiddenException('No perteneces a la empresa activa.');
      }
      memberRole = membership.role;
    } else {
      const [membership] = await this.database.db
        .select({ organizationId: member.organizationId, role: member.role })
        .from(member)
        .where(eq(member.userId, userId))
        .limit(1);

      if (!membership) {
        throw new ForbiddenException('Tu usuario no tiene una empresa asignada.');
      }
      authOrgId = membership.organizationId;
      memberRole = membership.role;
    }

    const organizationId = await resolveOrganizationId(this.database.db, authOrgId);
    if (!organizationId) {
      throw new ForbiddenException('La empresa seleccionada no está activa.');
    }

    const org = await withOrganization(this.database.db, organizationId, async (tx) => {
      const [row] = await tx
        .select({
          id: organizations.id,
          legalName: organizations.legalName,
          tradeName: organizations.tradeName,
        })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1);
      return row ?? null;
    });

    if (!org) {
      throw new ForbiddenException('No fue posible acceder a los datos de tu empresa.');
    }

    return {
      userId,
      name: userSession.user.name,
      email: userSession.user.email,
      organizationId: org.id,
      organizationName: org.tradeName ?? org.legalName,
      role: mapMemberRoleToAppRole(memberRole),
    };
  }
}
