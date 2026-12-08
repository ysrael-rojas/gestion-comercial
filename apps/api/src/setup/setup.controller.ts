import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import type { CompleteSetupResponse, SetupStatusResponse } from '@gestion-comercial/contract';
import { Controller, Get, HttpCode, HttpStatus, Inject, Post, UseGuards } from '@nestjs/common';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { SetupService } from './setup.service.js';

@Controller('setup')
export class SetupController {
  constructor(@Inject(SetupService) private readonly setupService: SetupService) {}

  @Get('status')
  @UseGuards(TenantAbilityGuard)
  async getStatus(@Tenant() tenant: TenantContext): Promise<SetupStatusResponse> {
    return this.setupService.getStatus(tenant);
  }

  @Post('complete')
  @HttpCode(HttpStatus.OK)
  @UseGuards(TenantAbilityGuard, AbilitiesGuard)
  @CheckAbilities({ action: 'update', subject: 'Organization' })
  async completeSetup(@Tenant() tenant: TenantContext): Promise<CompleteSetupResponse> {
    return this.setupService.completeSetup(tenant);
  }
}
