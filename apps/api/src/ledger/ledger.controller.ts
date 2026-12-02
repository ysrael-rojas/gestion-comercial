import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type CreateLedgerEntryBody,
  CreateLedgerEntryBodySchema,
  type LedgerEntry,
  type ListLedgerEntriesQuery,
  ListLedgerEntriesQuerySchema,
  type ListLedgerEntriesResponse,
} from '@gestion-comercial/contract';
import { Body, Controller, Get, Headers, Inject, Post, Query, UseGuards } from '@nestjs/common';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { LedgerService } from './ledger.service.js';

@Controller('ledger/entries')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class LedgerController {
  constructor(@Inject(LedgerService) private readonly ledgerService: LedgerService) {}

  @Get()
  @CheckAbilities({ action: 'read', subject: 'LedgerEntry' })
  async listEntries(
    @Tenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListLedgerEntriesQuerySchema)) query: ListLedgerEntriesQuery,
  ): Promise<ListLedgerEntriesResponse> {
    return this.ledgerService.list(tenant, query);
  }

  @Post()
  @CheckAbilities({ action: 'create', subject: 'LedgerEntry' })
  async createEntry(
    @Tenant() tenant: TenantContext,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(CreateLedgerEntryBodySchema)) body: CreateLedgerEntryBody,
  ): Promise<LedgerEntry> {
    return this.ledgerService.create(tenant, idempotencyKey, body);
  }
}
