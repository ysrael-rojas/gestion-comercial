import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type PaymentMethodsConfigResponse,
  type UpdatePaymentMethodsConfigBody,
  UpdatePaymentMethodsConfigBodySchema,
} from '@gestion-comercial/contract';
import { Body, Controller, Get, Inject, Put, UseGuards } from '@nestjs/common';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { PaymentMethodsConfigService } from './payment-methods.service.js';

@Controller('config/payment-methods')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class PaymentMethodsController {
  constructor(
    @Inject(PaymentMethodsConfigService)
    private readonly paymentMethodsService: PaymentMethodsConfigService,
  ) {}

  @Get()
  @CheckAbilities({ action: 'read', subject: 'PaymentMethodConfig' })
  async getPaymentMethods(@Tenant() tenant: TenantContext): Promise<PaymentMethodsConfigResponse> {
    return this.paymentMethodsService.getConfig(tenant);
  }

  @Put()
  @CheckAbilities({ action: 'update', subject: 'PaymentMethodConfig' })
  async updatePaymentMethods(
    @Tenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(UpdatePaymentMethodsConfigBodySchema))
    body: UpdatePaymentMethodsConfigBody,
  ): Promise<PaymentMethodsConfigResponse> {
    return this.paymentMethodsService.updateConfig(tenant, body);
  }
}
