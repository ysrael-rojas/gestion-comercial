import { AbilitiesGuard } from '@gestion-comercial/auth';
import { Global, Module } from '@nestjs/common';
import { TenantAbilityGuard, TenantContextService } from './tenant-context.js';

@Global()
@Module({
  providers: [TenantContextService, TenantAbilityGuard, AbilitiesGuard],
  exports: [TenantContextService, TenantAbilityGuard, AbilitiesGuard],
})
export class AuthContextModule {}
