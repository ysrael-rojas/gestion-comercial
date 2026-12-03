import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type CreateCreditSaleBody,
  CreateCreditSaleBodySchema,
  type CreateCreditSaleResponse,
  type ListObligationsQuery,
  ListObligationsQuerySchema,
  type ListObligationsResponse,
  type PayObligationBody,
  PayObligationBodySchema,
  type PayObligationResponse,
} from '@gestion-comercial/contract';
import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { ObligationsService } from './obligations.service.js';

@Controller('sales')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class SalesCreditController {
  constructor(
    @Inject(ObligationsService) private readonly obligationsService: ObligationsService,
  ) {}

  @Post('credit')
  @CheckAbilities(
    { action: 'create', subject: 'Sale' },
    { action: 'create', subject: 'PaymentObligation' },
  )
  async createCreditSale(
    @Tenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateCreditSaleBodySchema)) body: CreateCreditSaleBody,
  ): Promise<CreateCreditSaleResponse> {
    return this.obligationsService.createCreditSale(tenant, body);
  }
}

@Controller('obligations')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class ObligationsController {
  constructor(
    @Inject(ObligationsService) private readonly obligationsService: ObligationsService,
  ) {}

  @Get()
  @CheckAbilities({ action: 'read', subject: 'PaymentObligation' })
  async listObligations(
    @Tenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListObligationsQuerySchema)) query: ListObligationsQuery,
  ): Promise<ListObligationsResponse> {
    return this.obligationsService.listObligations(tenant, query);
  }

  @Post(':id/payments')
  @CheckAbilities({ action: 'create', subject: 'Payment' })
  async payObligation(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(PayObligationBodySchema)) body: PayObligationBody,
  ): Promise<PayObligationResponse> {
    return this.obligationsService.payObligation(tenant, id, idempotencyKey, body);
  }
}
