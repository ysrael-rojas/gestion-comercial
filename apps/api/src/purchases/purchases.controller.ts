import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type CheckPurchaseNumberQuery,
  CheckPurchaseNumberQuerySchema,
  type CheckPurchaseNumberResponse,
  type CreatePurchaseBody,
  CreatePurchaseBodySchema,
  type CreatePurchaseResponse,
  type ListPurchasesQuery,
  ListPurchasesQuerySchema,
  type ListPurchasesResponse,
  type PayPurchaseBody,
  PayPurchaseBodySchema,
  type PayPurchaseResponse,
  type PurchaseDetail,
  type PurchaseFormContextResponse,
  type SupplierPurchaseSeriesQuery,
  SupplierPurchaseSeriesQuerySchema,
  type SupplierPurchaseSeriesResponse,
  type VoidPurchaseBody,
  VoidPurchaseBodySchema,
  type VoidPurchaseResponse,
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
import { PurchasesService } from './purchases.service.js';

@Controller('purchases')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class PurchasesController {
  constructor(
    @Inject(PurchasesService)
    private readonly purchasesService: PurchasesService,
  ) {}

  @Get('form-context')
  @CheckAbilities({ action: 'read', subject: 'Purchase' })
  async getFormContext(@Tenant() tenant: TenantContext): Promise<PurchaseFormContextResponse> {
    return this.purchasesService.getFormContext(tenant);
  }

  @Get('check-number')
  @CheckAbilities({ action: 'create', subject: 'Purchase' })
  async checkNumber(
    @Tenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(CheckPurchaseNumberQuerySchema)) query: CheckPurchaseNumberQuery,
  ): Promise<CheckPurchaseNumberResponse> {
    return this.purchasesService.checkNumber(tenant, query);
  }

  @Get()
  @CheckAbilities({ action: 'read', subject: 'Purchase' })
  async listPurchases(
    @Tenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListPurchasesQuerySchema)) query: ListPurchasesQuery,
  ): Promise<ListPurchasesResponse> {
    return this.purchasesService.list(tenant, query);
  }

  @Post()
  @CheckAbilities({ action: 'create', subject: 'Purchase' })
  async createPurchase(
    @Tenant() tenant: TenantContext,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(CreatePurchaseBodySchema)) body: CreatePurchaseBody,
  ): Promise<CreatePurchaseResponse> {
    return this.purchasesService.create(tenant, idempotencyKey, body);
  }

  @Get(':id')
  @CheckAbilities({ action: 'read', subject: 'Purchase' })
  async getPurchase(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<PurchaseDetail> {
    return this.purchasesService.getById(tenant, id);
  }

  @Post(':id/pay')
  @CheckAbilities(
    { action: 'create', subject: 'Purchase' },
    { action: 'create', subject: 'OutgoingPayment' },
  )
  async payPurchase(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(PayPurchaseBodySchema)) body: PayPurchaseBody,
  ): Promise<PayPurchaseResponse> {
    return this.purchasesService.payPurchase(tenant, id, idempotencyKey, body);
  }

  @Post(':id/void')
  @HttpCode(200)
  @CheckAbilities({ action: 'void', subject: 'Purchase' })
  async voidPurchase(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(VoidPurchaseBodySchema.optional())) body?: VoidPurchaseBody,
  ): Promise<VoidPurchaseResponse> {
    return this.purchasesService.voidPurchase(tenant, id, body ?? {});
  }
}

@Controller('suppliers')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class SupplierPurchaseSeriesController {
  constructor(
    @Inject(PurchasesService)
    private readonly purchasesService: PurchasesService,
  ) {}

  @Get(':id/purchase-series')
  @CheckAbilities({ action: 'create', subject: 'Purchase' })
  async listSupplierPurchaseSeries(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query(new ZodValidationPipe(SupplierPurchaseSeriesQuerySchema))
    query: SupplierPurchaseSeriesQuery,
  ): Promise<SupplierPurchaseSeriesResponse> {
    return this.purchasesService.listSupplierSeries(tenant, id, query);
  }
}
