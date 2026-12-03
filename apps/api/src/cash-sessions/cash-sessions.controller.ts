import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type CashSession,
  type CloseCashSessionBody,
  CloseCashSessionBodySchema,
  type CloseCashSessionResponse,
  type CurrentCashSessionQuery,
  CurrentCashSessionQuerySchema,
  type CurrentCashSessionResponse,
  type ListCashSessionsQuery,
  ListCashSessionsQuerySchema,
  type ListCashSessionsResponse,
  type OpenCashSessionBody,
  OpenCashSessionBodySchema,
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
import { CashSessionsService } from './cash-sessions.service.js';

@Controller('cash-sessions')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class CashSessionsController {
  constructor(
    @Inject(CashSessionsService)
    private readonly cashSessionsService: CashSessionsService,
  ) {}

  @Get('current')
  @CheckAbilities({ action: 'read', subject: 'CashSession' })
  async getCurrent(
    @Tenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(CurrentCashSessionQuerySchema)) query: CurrentCashSessionQuery,
  ): Promise<CurrentCashSessionResponse> {
    return this.cashSessionsService.getCurrent(tenant, query.accountId);
  }

  @Get()
  @CheckAbilities({ action: 'read', subject: 'CashSession' })
  async list(
    @Tenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListCashSessionsQuerySchema)) query: ListCashSessionsQuery,
  ): Promise<ListCashSessionsResponse> {
    return this.cashSessionsService.list(tenant, query);
  }

  @Post('open')
  @CheckAbilities({ action: 'create', subject: 'CashSession' })
  async open(
    @Tenant() tenant: TenantContext,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(OpenCashSessionBodySchema)) body: OpenCashSessionBody,
  ): Promise<CashSession> {
    return this.cashSessionsService.open(tenant, idempotencyKey, body);
  }

  @Post(':id/close')
  @HttpCode(200)
  @CheckAbilities({ action: 'update', subject: 'CashSession' })
  async close(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(CloseCashSessionBodySchema)) body: CloseCashSessionBody,
  ): Promise<CloseCashSessionResponse> {
    return this.cashSessionsService.close(tenant, id, idempotencyKey, body);
  }
}
