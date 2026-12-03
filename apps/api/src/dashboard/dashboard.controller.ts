import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type DashboardTodayResponse,
  type ListDashboardMovementsQuery,
  ListDashboardMovementsQuerySchema,
  type ListDashboardMovementsResponse,
} from '@gestion-comercial/contract';
import { Controller, Get, Inject, Query, UseGuards } from '@nestjs/common';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { DashboardService } from './dashboard.service.js';

@Controller('dashboard')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class DashboardController {
  constructor(@Inject(DashboardService) private readonly dashboardService: DashboardService) {}

  @Get('today')
  @CheckAbilities({ action: 'read', subject: 'Dashboard' })
  async getToday(@Tenant() tenant: TenantContext): Promise<DashboardTodayResponse> {
    return this.dashboardService.getToday(tenant);
  }

  @Get('movements')
  @CheckAbilities({ action: 'read', subject: 'Dashboard' })
  async listMovements(
    @Tenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListDashboardMovementsQuerySchema))
    query: ListDashboardMovementsQuery,
  ): Promise<ListDashboardMovementsResponse> {
    return this.dashboardService.listMovements(tenant, query);
  }
}
