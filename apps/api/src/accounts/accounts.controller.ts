import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type AccountListResponse,
  type AccountWithBalance,
  type CreateAccountBody,
  CreateAccountBodySchema,
  type UpdateAccountBody,
  UpdateAccountBodySchema,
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
  UseGuards,
} from '@nestjs/common';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { AccountsService } from './accounts.service.js';

@Controller('accounts')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class AccountsController {
  constructor(@Inject(AccountsService) private readonly accountsService: AccountsService) {}

  @Get()
  @CheckAbilities({ action: 'read', subject: 'Account' })
  async listAccounts(@Tenant() tenant: TenantContext): Promise<AccountListResponse> {
    return this.accountsService.list(tenant);
  }

  @Post()
  @CheckAbilities({ action: 'create', subject: 'Account' })
  async createAccount(
    @Tenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateAccountBodySchema)) body: CreateAccountBody,
  ): Promise<AccountWithBalance> {
    return this.accountsService.create(tenant, body);
  }

  @Patch(':id')
  @CheckAbilities({ action: 'update', subject: 'Account' })
  async updateAccount(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateAccountBodySchema)) body: UpdateAccountBody,
  ): Promise<AccountWithBalance> {
    return this.accountsService.update(tenant, id, body);
  }
}
