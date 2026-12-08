import {
  type AppAbility,
  type AppRole,
  defineAbilityFor,
  isDisabledMemberRole,
  mapMemberRoleToAppRole,
  type RequestWithAbility,
} from '@gestion-comercial/auth';
import { member, resolveOrganizationId } from '@gestion-comercial/db';
import {
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { UserSession } from '@thallesp/nestjs-better-auth';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../db/database.service.js';

export interface TenantContext {
  userId: string;
  userName: string;
  userEmail: string;
  authOrganizationId: string;
  organizationId: string;
  role: AppRole;
  ability: AppAbility;
}

export interface RequestWithTenant extends RequestWithAbility {
  session?: UserSession;
  tenantContext?: TenantContext;
}

@Injectable()
export class TenantContextService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async resolve(userSession: UserSession): Promise<TenantContext> {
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

    if (isDisabledMemberRole(memberRole)) {
      throw new ForbiddenException(
        'Tu acceso a esta empresa fue desactivado. Consulta con el administrador.',
      );
    }

    const role = mapMemberRoleToAppRole(memberRole);
    const ability = defineAbilityFor({ role, userId, organizationId });

    return {
      userId,
      userName: userSession.user.name,
      userEmail: userSession.user.email,
      authOrganizationId: authOrgId,
      organizationId,
      role,
      ability,
    };
  }
}

@Injectable()
export class TenantAbilityGuard implements CanActivate {
  constructor(
    @Inject(TenantContextService) private readonly tenantContextService: TenantContextService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithTenant>();
    if (!request.session?.user?.id) {
      throw new UnauthorizedException('Debes iniciar sesión para continuar.');
    }

    if (!request.tenantContext) {
      const tenant = await this.tenantContextService.resolve(request.session);
      request.tenantContext = tenant;
      request.appAbility = tenant.ability;
    }

    return true;
  }
}

export const Tenant = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): TenantContext => {
    const request = ctx.switchToHttp().getRequest<RequestWithTenant>();
    if (!request.tenantContext) {
      throw new ForbiddenException('No se pudo determinar tu empresa activa.');
    }
    return request.tenantContext;
  },
);
