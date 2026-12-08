import type { MeResponse } from '@gestion-comercial/contract';
import { organizations, withOrganization } from '@gestion-comercial/db';
import { Controller, ForbiddenException, Get, Inject, UseGuards } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { DatabaseService } from '../db/database.service.js';

@Controller('me')
@UseGuards(TenantAbilityGuard)
export class MeController {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  @Get()
  async getMe(@Tenant() tenant: TenantContext): Promise<MeResponse> {
    const org = await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const [row] = await tx
        .select({
          id: organizations.id,
          legalName: organizations.legalName,
          tradeName: organizations.tradeName,
          isSetupComplete: organizations.isSetupComplete,
        })
        .from(organizations)
        .where(eq(organizations.id, tenant.organizationId))
        .limit(1);
      return row ?? null;
    });

    if (!org) {
      throw new ForbiddenException('No fue posible acceder a los datos de tu empresa.');
    }

    return {
      userId: tenant.userId,
      name: tenant.userName,
      email: tenant.userEmail,
      organizationId: org.id,
      organizationName: org.tradeName ?? org.legalName,
      role: tenant.role,
      isSetupComplete: org.isSetupComplete,
    };
  }
}
