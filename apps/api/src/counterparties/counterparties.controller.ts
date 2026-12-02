import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type Counterparty,
  type CreateCounterpartyBody,
  CreateCounterpartyBodySchema,
  type ListCounterpartiesQuery,
  ListCounterpartiesQuerySchema,
  type ListCounterpartiesResponse,
  type UpdateCounterpartyBody,
  UpdateCounterpartyBodySchema,
} from '@gestion-comercial/contract';
import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { CounterpartiesService } from './counterparties.service.js';

@Controller('counterparties')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class CounterpartiesController {
  constructor(
    @Inject(CounterpartiesService)
    private readonly counterpartiesService: CounterpartiesService,
  ) {}

  @Get()
  @CheckAbilities({ action: 'read', subject: 'Counterparty' })
  async listCounterparties(
    @Tenant() tenant: TenantContext,
    @Query(new ZodValidationPipe(ListCounterpartiesQuerySchema)) query: ListCounterpartiesQuery,
  ): Promise<ListCounterpartiesResponse> {
    return this.counterpartiesService.list(tenant, query);
  }

  @Get(':id')
  @CheckAbilities({ action: 'read', subject: 'Counterparty' })
  async getCounterparty(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
  ): Promise<Counterparty> {
    return this.counterpartiesService.getById(tenant, id);
  }

  @Post()
  @CheckAbilities({ action: 'create', subject: 'Counterparty' })
  async createCounterparty(
    @Tenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateCounterpartyBodySchema)) body: CreateCounterpartyBody,
  ): Promise<Counterparty> {
    return this.counterpartiesService.create(tenant, body);
  }

  @Patch(':id')
  @CheckAbilities({ action: 'update', subject: 'Counterparty' })
  async updateCounterparty(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateCounterpartyBodySchema)) body: UpdateCounterpartyBody,
  ): Promise<Counterparty> {
    return this.counterpartiesService.update(tenant, id, body);
  }
}
