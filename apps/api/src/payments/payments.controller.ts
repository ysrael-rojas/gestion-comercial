import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type CollectSaleBody,
  CollectSaleBodySchema,
  type CollectSaleResponse,
  type CreatePaymentBody,
  CreatePaymentBodySchema,
  type CreatePaymentResponse,
  type ListPaymentsQuery,
  ListPaymentsQuerySchema,
  type ListPaymentsResponse,
  type ReversePaymentBody,
  ReversePaymentBodySchema,
  type ReversePaymentResponse,
  type SellerTodayResponse,
} from '@gestion-comercial/contract';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { PaymentsService } from './payments.service.js';

@Controller('sales')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class SalesCollectController {
  constructor(
    @Inject(PaymentsService)
    private readonly paymentsService: PaymentsService,
  ) {}

  @Post('collect')
  @CheckAbilities({ action: 'create', subject: 'Sale' }, { action: 'create', subject: 'Payment' })
  async collectSale(
    @Tenant() tenant: TenantContext,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(CollectSaleBodySchema)) body: CollectSaleBody,
  ): Promise<CollectSaleResponse> {
    return this.paymentsService.collectSale(tenant, idempotencyKey, body);
  }
}

@Controller('payments')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class PaymentsController {
  constructor(
    @Inject(PaymentsService)
    private readonly paymentsService: PaymentsService,
  ) {}

  @Get()
  @CheckAbilities({ action: 'read', subject: 'Payment' })
  async listPayments(
    @Tenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListPaymentsQuerySchema)) query: ListPaymentsQuery,
  ): Promise<ListPaymentsResponse> {
    return this.paymentsService.listPayments(tenant, query);
  }

  @Post()
  @CheckAbilities({ action: 'create', subject: 'Payment' })
  async createPayment(
    @Tenant() tenant: TenantContext,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(CreatePaymentBodySchema)) body: CreatePaymentBody,
  ): Promise<CreatePaymentResponse> {
    return this.paymentsService.createPayment(tenant, idempotencyKey, body);
  }

  @Post(':id/reverse')
  @HttpCode(200)
  @CheckAbilities({ action: 'reverse', subject: 'Payment' })
  async reversePayment(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(ReversePaymentBodySchema.optional())) body?: ReversePaymentBody,
  ): Promise<ReversePaymentResponse> {
    return this.paymentsService.reversePayment(tenant, id, idempotencyKey, body ?? {});
  }
}

@Controller('seller')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class SellerTodayController {
  constructor(
    @Inject(PaymentsService)
    private readonly paymentsService: PaymentsService,
  ) {}

  @Get('today')
  @CheckAbilities({ action: 'read', subject: 'Sale' }, { action: 'read', subject: 'Payment' })
  async getSellerToday(@Tenant() tenant: TenantContext): Promise<SellerTodayResponse> {
    return this.paymentsService.getSellerToday(tenant);
  }
}
