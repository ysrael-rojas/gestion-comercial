import { AbilitiesGuard, CheckAbilities } from '@gestion-comercial/auth';
import {
  type CloseVoucherSeriesBody,
  CloseVoucherSeriesBodySchema,
  type CreateVoucherSeriesBody,
  CreateVoucherSeriesBodySchema,
  type UpdateVoucherSeriesBody,
  UpdateVoucherSeriesBodySchema,
  type VoucherSeries,
  type VoucherSeriesListResponse,
} from '@gestion-comercial/contract';
import { voucherSeries, withOrganization } from '@gestion-comercial/db';
import { businessDate } from '@gestion-comercial/domain';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { and, asc, desc, eq } from 'drizzle-orm';
import { Tenant, TenantAbilityGuard, type TenantContext } from '../auth/tenant-context.js';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe.js';
import { DatabaseService } from '../db/database.service.js';
import { ConfigAuditLogService } from './config.audit-log.service.js';
import { isPgUniqueViolation, mapVoucherSeries } from './config.mappers.js';

@Controller('config/voucher-series')
@UseGuards(TenantAbilityGuard, AbilitiesGuard)
export class VoucherSeriesController {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(ConfigAuditLogService) private readonly auditLog: ConfigAuditLogService,
  ) {}

  @Get()
  @CheckAbilities({ action: 'read', subject: 'VoucherSeries' })
  async listSeries(@Tenant() tenant: TenantContext): Promise<VoucherSeriesListResponse> {
    const rows = await withOrganization(this.database.db, tenant.organizationId, async (tx) =>
      tx
        .select()
        .from(voucherSeries)
        .where(eq(voucherSeries.organizationId, tenant.organizationId))
        .orderBy(
          asc(voucherSeries.voucherType),
          desc(voucherSeries.isDefault),
          desc(voucherSeries.validFrom),
          asc(voucherSeries.series),
        ),
    );

    return {
      items: rows.map(mapVoucherSeries),
    };
  }

  @Post()
  @CheckAbilities({ action: 'create', subject: 'VoucherSeries' })
  async createSeries(
    @Tenant() tenant: TenantContext,
    @Body(new ZodValidationPipe(CreateVoucherSeriesBodySchema)) body: CreateVoucherSeriesBody,
  ): Promise<VoucherSeries> {
    const startingCorrelativo = body.startingCorrelativo ?? 1;
    const lastUsedCorrelativo = body.lastUsedCorrelativo ?? startingCorrelativo - 1;
    if (lastUsedCorrelativo < startingCorrelativo - 1) {
      throw new BadRequestException(
        `El último número usado no puede ser menor que ${startingCorrelativo - 1}.`,
      );
    }

    const validFrom = body.validFrom ?? businessDate();

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        if (body.isDefault) {
          await tx
            .update(voucherSeries)
            .set({
              isDefault: false,
              updatedAt: new Date(),
              updatedBy: tenant.userId,
            })
            .where(
              and(
                eq(voucherSeries.organizationId, tenant.organizationId),
                eq(voucherSeries.voucherType, body.voucherType),
                eq(voucherSeries.isDefault, true),
              ),
            );
        }

        const [created] = await tx
          .insert(voucherSeries)
          .values({
            organizationId: tenant.organizationId,
            voucherType: body.voucherType,
            series: body.series,
            numberingMode: body.numberingMode,
            startingCorrelativo,
            lastUsedCorrelativo,
            validFrom,
            validTo: null,
            isDefault: body.isDefault,
            externalSystem: body.externalSystem?.trim() || null,
            notes: body.notes?.trim() || null,
            createdBy: tenant.userId,
          })
          .returning();

        if (!created) {
          throw new Error('Failed to create voucher series');
        }

        const mapped = mapVoucherSeries(created);
        await this.auditLog.record(tx, {
          organizationId: tenant.organizationId,
          entityType: 'voucher_series',
          entityId: created.id,
          action: 'create',
          changes: {
            before: null,
            after: {
              voucherType: mapped.voucherType,
              series: mapped.series,
              numberingMode: mapped.numberingMode,
              startingCorrelativo: mapped.startingCorrelativo,
              lastUsedCorrelativo: mapped.lastUsedCorrelativo,
              validFrom: mapped.validFrom,
              isDefault: mapped.isDefault,
              externalSystem: mapped.externalSystem,
            },
          },
          reason: `Alta de serie ${mapped.series}`,
          changedBy: tenant.userId,
        });

        return mapped;
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException(
          `Ya existe la serie ${body.series} para ese tipo de comprobante en tu empresa.`,
        );
      }
      throw error;
    }
  }

  @Patch(':id')
  @CheckAbilities({ action: 'update', subject: 'VoucherSeries' })
  async updateSeries(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(UpdateVoucherSeriesBodySchema)) body: UpdateVoucherSeriesBody,
  ): Promise<VoucherSeries> {
    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        const [existing] = await tx
          .select()
          .from(voucherSeries)
          .where(
            and(eq(voucherSeries.id, id), eq(voucherSeries.organizationId, tenant.organizationId)),
          )
          .limit(1);

        if (!existing) {
          throw new NotFoundException('No encontramos la serie indicada.');
        }

        if (body.isDefault === true && existing.validTo !== null) {
          throw new ConflictException('No puedes marcar como predeterminada una serie cerrada.');
        }

        if (
          body.lastUsedCorrelativo !== undefined &&
          body.lastUsedCorrelativo < existing.startingCorrelativo - 1
        ) {
          throw new BadRequestException(
            `El último número usado no puede ser menor a ${existing.startingCorrelativo - 1}.`,
          );
        }

        if (
          body.lastUsedCorrelativo !== undefined &&
          body.lastUsedCorrelativo !== existing.lastUsedCorrelativo &&
          (!body.reason || body.reason.trim().length < 3)
        ) {
          throw new BadRequestException(
            'Debes indicar el motivo al ajustar el último número usado.',
          );
        }

        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};
        const patch: Partial<typeof voucherSeries.$inferInsert> = {};

        if (body.numberingMode !== undefined && body.numberingMode !== existing.numberingMode) {
          before.numberingMode = existing.numberingMode;
          after.numberingMode = body.numberingMode;
          patch.numberingMode = body.numberingMode;
        }
        if (
          body.lastUsedCorrelativo !== undefined &&
          body.lastUsedCorrelativo !== existing.lastUsedCorrelativo
        ) {
          before.lastUsedCorrelativo = existing.lastUsedCorrelativo;
          after.lastUsedCorrelativo = body.lastUsedCorrelativo;
          patch.lastUsedCorrelativo = body.lastUsedCorrelativo;
        }
        if (body.isDefault !== undefined && body.isDefault !== existing.isDefault) {
          before.isDefault = existing.isDefault;
          after.isDefault = body.isDefault;
          patch.isDefault = body.isDefault;

          if (body.isDefault) {
            await tx
              .update(voucherSeries)
              .set({
                isDefault: false,
                updatedAt: new Date(),
                updatedBy: tenant.userId,
              })
              .where(
                and(
                  eq(voucherSeries.organizationId, tenant.organizationId),
                  eq(voucherSeries.voucherType, existing.voucherType),
                  eq(voucherSeries.isDefault, true),
                ),
              );
          }
        }
        if (body.externalSystem !== undefined) {
          const nextExternal = body.externalSystem?.trim() || null;
          if (nextExternal !== existing.externalSystem) {
            before.externalSystem = existing.externalSystem;
            after.externalSystem = nextExternal;
            patch.externalSystem = nextExternal;
          }
        }
        if (body.notes !== undefined) {
          const nextNotes = body.notes?.trim() || null;
          if (nextNotes !== existing.notes) {
            before.notes = existing.notes;
            after.notes = nextNotes;
            patch.notes = nextNotes;
          }
        }

        if (Object.keys(after).length === 0) {
          return mapVoucherSeries(existing);
        }

        const [updated] = await tx
          .update(voucherSeries)
          .set({
            ...patch,
            updatedAt: new Date(),
            updatedBy: tenant.userId,
          })
          .where(eq(voucherSeries.id, existing.id))
          .returning();

        if (!updated) {
          throw new NotFoundException('No fue posible actualizar la serie.');
        }

        await this.auditLog.record(tx, {
          organizationId: tenant.organizationId,
          entityType: 'voucher_series',
          entityId: updated.id,
          action: 'update',
          changes: { before, after },
          reason: body.reason?.trim() || `Actualización de serie ${existing.series.trim()}`,
          changedBy: tenant.userId,
        });

        return mapVoucherSeries(updated);
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException('Ya existe otra serie predeterminada activa para este tipo.');
      }
      throw error;
    }
  }

  @Post(':id/close')
  @HttpCode(200)
  @CheckAbilities({ action: 'update', subject: 'VoucherSeries' })
  async closeSeries(
    @Tenant() tenant: TenantContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(CloseVoucherSeriesBodySchema)) body: CloseVoucherSeriesBody,
  ): Promise<VoucherSeries> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(voucherSeries)
        .where(
          and(eq(voucherSeries.id, id), eq(voucherSeries.organizationId, tenant.organizationId)),
        )
        .limit(1);

      if (!existing) {
        throw new NotFoundException('No encontramos la serie indicada.');
      }

      if (existing.validTo !== null) {
        throw new ConflictException('Esta serie ya fue cerrada anteriormente.');
      }

      const validTo = body.validTo ?? businessDate();
      if (validTo < existing.validFrom) {
        throw new BadRequestException(
          `La fecha de cierre (${validTo}) no puede ser anterior al inicio (${existing.validFrom}).`,
        );
      }

      const [updated] = await tx
        .update(voucherSeries)
        .set({
          validTo,
          isDefault: false,
          updatedAt: new Date(),
          updatedBy: tenant.userId,
        })
        .where(eq(voucherSeries.id, existing.id))
        .returning();

      if (!updated) {
        throw new NotFoundException('No fue posible cerrar la serie.');
      }

      await this.auditLog.record(tx, {
        organizationId: tenant.organizationId,
        entityType: 'voucher_series',
        entityId: updated.id,
        action: 'update',
        changes: {
          before: {
            validTo: existing.validTo,
            isDefault: existing.isDefault,
          },
          after: {
            validTo: updated.validTo,
            isDefault: updated.isDefault,
          },
        },
        reason: body.reason.trim(),
        changedBy: tenant.userId,
      });

      return mapVoucherSeries(updated);
    });
  }
}
