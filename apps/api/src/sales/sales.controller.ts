import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type CheckSaleNumberQuery,
  CheckSaleNumberQuerySchema,
  type CheckSaleNumberResponse,
  type CreateSaleBody,
  CreateSaleBodySchema,
  type CreateSaleResponse,
  type ListSalesQuery,
  ListSalesQuerySchema,
  type ListSalesResponse,
  type Sale,
  type SaleDetail,
  type SaleFormContextResponse,
  type VoidGapSaleBody,
  VoidGapSaleBodySchema,
  type VoidSaleBody,
  VoidSaleBodySchema,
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
import { SalesService } from './sales.service.js';

@Controller('sales')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class SalesController {
  constructor(
    @Inject(SalesService)
    private readonly salesService: SalesService,
  ) {}

  @Get('form-context')
  @CheckAbilities({ action: 'read', subject: 'Sale' })
  async getFormContext(@Tenant() tenant: TenantContext): Promise<SaleFormContextResponse> {
    return this.salesService.getFormContext(tenant);
  }

  @Get('check-number')
  @CheckAbilities({ action: 'create', subject: 'HistoricalSale' })
  async checkNumber(
    @Tenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(CheckSaleNumberQuerySchema)) query: CheckSaleNumberQuery,
  ): Promise<CheckSaleNumberResponse> {
    return this.salesService.checkNumber(tenant, query);
  }

  @Get()
  @CheckAbilities({ action: 'read', subject: 'Sale' })
  async listSales(
    @Tenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListSalesQuerySchema)) query: ListSalesQuery,
  ): Promise<ListSalesResponse> {
    return this.salesService.list(tenant, query);
  }

  @Post()
  @CheckAbilities({ action: 'create', subject: 'Sale' })
  async createSale(
    @Tenant() tenant: TenantContext,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(CreateSaleBodySchema)) body: CreateSaleBody,
  ): Promise<CreateSaleResponse> {
    return this.salesService.create(tenant, body, idempotencyKey);
  }

  @Post('void-gap')
  @CheckAbilities({ action: 'void', subject: 'Sale' })
  async voidGapSale(
    @Tenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(VoidGapSaleBodySchema)) body: VoidGapSaleBody,
  ): Promise<Sale> {
    return this.salesService.voidGap(tenant, body);
  }

  @Get(':id')
  @CheckAbilities({ action: 'read', subject: 'Sale' })
  async getSale(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<SaleDetail> {
    return this.salesService.getById(tenant, id);
  }

  @Post(':id/void')
  @HttpCode(200)
  @CheckAbilities({ action: 'void', subject: 'Sale' })
  async voidSale(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(VoidSaleBodySchema.optional())) body?: VoidSaleBody,
  ): Promise<Sale> {
    return this.salesService.voidSale(tenant, id, body ?? {});
  }
}
