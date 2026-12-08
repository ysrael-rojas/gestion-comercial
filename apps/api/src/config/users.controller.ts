import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type CreateOrganizationUserBody,
  CreateOrganizationUserBodySchema,
  type ListOrganizationUsersResponse,
  type OrganizationUser,
  type UpdateOrganizationUserBody,
  UpdateOrganizationUserBodySchema,
} from '@gestion-comercial/contract';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { UsersConfigService } from './users.service.js';

@Controller('config/users')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class UsersConfigController {
  constructor(@Inject(UsersConfigService) private readonly usersService: UsersConfigService) {}

  @Get()
  @CheckAbilities({ action: 'read', subject: 'User' })
  async listUsers(@Tenant() tenant: TenantContext): Promise<ListOrganizationUsersResponse> {
    return this.usersService.listUsers(tenant);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @CheckAbilities({ action: 'create', subject: 'User' })
  async createUser(
    @Tenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateOrganizationUserBodySchema)) body: CreateOrganizationUserBody,
  ): Promise<OrganizationUser> {
    return this.usersService.createUser(tenant, body);
  }

  @Patch(':id')
  @CheckAbilities({ action: 'update', subject: 'User' })
  async updateUser(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateOrganizationUserBodySchema)) body: UpdateOrganizationUserBody,
  ): Promise<OrganizationUser> {
    return this.usersService.updateUser(tenant, id, body);
  }
}
