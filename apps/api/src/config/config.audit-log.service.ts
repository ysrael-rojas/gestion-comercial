import type {
  ConfigAuditLogItem,
  ListAuditLogQuery,
  ListAuditLogResponse,
} from '@gestion-comercial/contract';
import {
  type ConfigAuditLogRow,
  configAuditLog,
  type OrganizationTx,
  organizations,
  user,
  voucherSeries,
  withOrganization,
} from '@gestion-comercial/db';
import { businessDate } from '@gestion-comercial/domain';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, lt, or } from 'drizzle-orm';
import { DatabaseService } from '../db/database.service.js';

export interface RecordAuditParams {
  organizationId: string;
  entityType: string;
  entityId: string;
  action: 'create' | 'update' | 'delete' | 'revert';
  changes: Record<string, unknown>;
  reason?: string | null;
  changedBy: string;
}

const REVERTABLE_ENTITIES = new Set(['organization', 'voucher_series']);

@Injectable()
export class ConfigAuditLogService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async record(tx: OrganizationTx, params: RecordAuditParams): Promise<ConfigAuditLogRow> {
    const [inserted] = await tx
      .insert(configAuditLog)
      .values({
        organizationId: params.organizationId,
        entityType: params.entityType,
        entityId: params.entityId,
        action: params.action,
        changes: params.changes,
        reason: params.reason?.trim() ? params.reason.trim() : null,
        changedBy: params.changedBy,
      })
      .returning();

    if (!inserted) {
      throw new Error('Failed to insert config_audit_log entry');
    }

    return inserted;
  }

  async list(organizationId: string, query: ListAuditLogQuery): Promise<ListAuditLogResponse> {
    return withOrganization(this.database.db, organizationId, async (tx) => {
      const conditions = [eq(configAuditLog.organizationId, organizationId)];
      if (query.entityType && query.entityType.length > 0) {
        conditions.push(eq(configAuditLog.entityType, query.entityType));
      }

      if (query.cursor) {
        const [cursorTimeRaw, cursorId] = query.cursor.split('|');
        if (cursorTimeRaw && cursorId) {
          const cursorDate = new Date(cursorTimeRaw);
          if (!Number.isNaN(cursorDate.getTime())) {
            const cursorClause = or(
              lt(configAuditLog.changedAt, cursorDate),
              and(eq(configAuditLog.changedAt, cursorDate), lt(configAuditLog.id, cursorId)),
            );
            if (cursorClause) {
              conditions.push(cursorClause);
            }
          }
        }
      }

      const rows = await tx
        .select({
          row: configAuditLog,
          changedByName: user.name,
        })
        .from(configAuditLog)
        .leftJoin(user, eq(configAuditLog.changedBy, user.id))
        .where(and(...conditions))
        .orderBy(desc(configAuditLog.changedAt), desc(configAuditLog.id))
        .limit(query.limit + 1);

      const revertedRows = await tx
        .select({ changes: configAuditLog.changes })
        .from(configAuditLog)
        .where(
          and(
            eq(configAuditLog.organizationId, organizationId),
            eq(configAuditLog.action, 'revert'),
          ),
        );

      const revertedIds = new Set<string>();
      for (const item of revertedRows) {
        const revertedAuditId = item.changes.revertedAuditId;
        if (typeof revertedAuditId === 'string') {
          revertedIds.add(revertedAuditId);
        }
      }

      const hasMore = rows.length > query.limit;
      const sliced = hasMore ? rows.slice(0, query.limit) : rows;

      const items: ConfigAuditLogItem[] = sliced.map(({ row, changedByName }) => ({
        id: row.id,
        entityType: row.entityType,
        entityId: row.entityId,
        action: row.action,
        changes: row.changes,
        reason: row.reason ?? null,
        changedAt: row.changedAt.toISOString(),
        changedBy: row.changedBy,
        changedByName: changedByName ?? 'Usuario',
        canRevert:
          REVERTABLE_ENTITIES.has(row.entityType) &&
          row.action !== 'delete' &&
          !revertedIds.has(row.id),
      }));

      const last = sliced[sliced.length - 1]?.row;
      const nextCursor = hasMore && last ? `${last.changedAt.toISOString()}|${last.id}` : null;

      return { items, nextCursor };
    });
  }

  async revert(
    organizationId: string,
    auditId: string,
    userId: string,
    reason?: string,
  ): Promise<ConfigAuditLogItem> {
    return withOrganization(this.database.db, organizationId, async (tx) => {
      const [target] = await tx
        .select()
        .from(configAuditLog)
        .where(
          and(eq(configAuditLog.id, auditId), eq(configAuditLog.organizationId, organizationId)),
        )
        .limit(1);

      if (!target) {
        throw new NotFoundException('No encontramos el cambio que intentas deshacer.');
      }

      if (!REVERTABLE_ENTITIES.has(target.entityType)) {
        throw new BadRequestException('Este tipo de cambio no puede deshacerse automáticamente.');
      }

      const existingReverts = await tx
        .select({ id: configAuditLog.id, changes: configAuditLog.changes })
        .from(configAuditLog)
        .where(
          and(
            eq(configAuditLog.organizationId, organizationId),
            eq(configAuditLog.action, 'revert'),
          ),
        );

      const alreadyReverted = existingReverts.some(
        (item) => item.changes.revertedAuditId === target.id,
      );
      if (alreadyReverted) {
        throw new ConflictException('Este cambio ya fue deshecho anteriormente.');
      }

      const before = isRecord(target.changes.before) ? target.changes.before : null;
      const after = isRecord(target.changes.after) ? target.changes.after : null;

      let revertChanges: Record<string, unknown>;

      if (target.entityType === 'organization') {
        if (!before) {
          throw new BadRequestException(
            'No es posible deshacer la creación inicial de la empresa.',
          );
        }

        const [currentOrg] = await tx
          .select()
          .from(organizations)
          .where(eq(organizations.id, target.entityId))
          .limit(1);

        if (!currentOrg) {
          throw new NotFoundException('La empresa asociada al cambio ya no existe.');
        }

        const patch: Partial<typeof organizations.$inferInsert> = {
          updatedAt: new Date(),
          updatedBy: userId,
        };
        const currentSnapshot: Record<string, unknown> = {};

        for (const [key, val] of Object.entries(before)) {
          if (key === 'legalName' && typeof val === 'string') {
            currentSnapshot.legalName = currentOrg.legalName;
            patch.legalName = val;
          } else if (key === 'tradeName') {
            currentSnapshot.tradeName = currentOrg.tradeName;
            patch.tradeName = typeof val === 'string' ? val : null;
          } else if (key === 'ruc' && typeof val === 'string') {
            currentSnapshot.ruc = currentOrg.ruc;
            patch.ruc = val;
          } else if (
            key === 'taxRegime' &&
            (val === 'nrus' || val === 'rer' || val === 'mype_tributario' || val === 'general')
          ) {
            currentSnapshot.taxRegime = currentOrg.taxRegime;
            patch.taxRegime = val;
          } else if (key === 'establishmentCode' && typeof val === 'string') {
            currentSnapshot.establishmentCode = currentOrg.establishmentCode;
            patch.establishmentCode = val;
          } else if (key === 'economicActivity') {
            currentSnapshot.economicActivity = currentOrg.economicActivity;
            patch.economicActivity = typeof val === 'string' ? val : null;
          } else if (key === 'address') {
            currentSnapshot.address = currentOrg.address;
            patch.address = typeof val === 'string' ? val : null;
          } else if (key === 'phone') {
            currentSnapshot.phone = currentOrg.phone;
            patch.phone = typeof val === 'string' ? val : null;
          } else if (key === 'email') {
            currentSnapshot.email = currentOrg.email;
            patch.email = typeof val === 'string' ? val : null;
          } else if (key === 'logoUrl') {
            currentSnapshot.logoUrl = currentOrg.logoUrl;
            patch.logoUrl = typeof val === 'string' ? val : null;
          } else if (
            key === 'defaultVoucherType' &&
            (val === '01' || val === '03' || val === '07' || val === '08' || val === '12')
          ) {
            currentSnapshot.defaultVoucherType = currentOrg.defaultVoucherType;
            patch.defaultVoucherType = val;
          }
        }

        await tx.update(organizations).set(patch).where(eq(organizations.id, target.entityId));

        revertChanges = {
          before: currentSnapshot,
          after: before,
          revertedAuditId: target.id,
        };
      } else {
        const [currentSeries] = await tx
          .select()
          .from(voucherSeries)
          .where(
            and(
              eq(voucherSeries.id, target.entityId),
              eq(voucherSeries.organizationId, organizationId),
            ),
          )
          .limit(1);

        if (!currentSeries) {
          throw new NotFoundException('La serie asociada al cambio ya no existe.');
        }

        if (target.action === 'create' || (!before && after)) {
          const today = businessDate();
          const closedDate = today < currentSeries.validFrom ? currentSeries.validFrom : today;

          await tx
            .update(voucherSeries)
            .set({
              validTo: closedDate,
              isDefault: false,
              updatedAt: new Date(),
              updatedBy: userId,
            })
            .where(eq(voucherSeries.id, currentSeries.id));

          revertChanges = {
            before: {
              validTo: currentSeries.validTo,
              isDefault: currentSeries.isDefault,
            },
            after: {
              validTo: closedDate,
              isDefault: false,
            },
            revertedAuditId: target.id,
          };
        } else if (before) {
          const patch: Partial<typeof voucherSeries.$inferInsert> = {
            updatedAt: new Date(),
            updatedBy: userId,
          };
          const currentSnapshot: Record<string, unknown> = {};

          if (
            'numberingMode' in before &&
            (before.numberingMode === 'auto' || before.numberingMode === 'manual')
          ) {
            currentSnapshot.numberingMode = currentSeries.numberingMode;
            patch.numberingMode = before.numberingMode;
          }
          if ('lastUsedCorrelativo' in before && typeof before.lastUsedCorrelativo === 'number') {
            currentSnapshot.lastUsedCorrelativo = currentSeries.lastUsedCorrelativo;
            patch.lastUsedCorrelativo = before.lastUsedCorrelativo;
          }
          if ('validTo' in before) {
            currentSnapshot.validTo = currentSeries.validTo;
            patch.validTo = typeof before.validTo === 'string' ? before.validTo : null;
          }
          if ('isDefault' in before && typeof before.isDefault === 'boolean') {
            currentSnapshot.isDefault = currentSeries.isDefault;
            patch.isDefault = before.isDefault;
            const resultingValidTo =
              'validTo' in patch ? (patch.validTo ?? null) : currentSeries.validTo;
            if (before.isDefault && resultingValidTo === null) {
              await tx
                .update(voucherSeries)
                .set({ isDefault: false, updatedAt: new Date(), updatedBy: userId })
                .where(
                  and(
                    eq(voucherSeries.organizationId, organizationId),
                    eq(voucherSeries.voucherType, currentSeries.voucherType),
                    eq(voucherSeries.isDefault, true),
                  ),
                );
            }
          }
          if ('externalSystem' in before) {
            currentSnapshot.externalSystem = currentSeries.externalSystem;
            patch.externalSystem =
              typeof before.externalSystem === 'string' ? before.externalSystem : null;
          }
          if ('notes' in before) {
            currentSnapshot.notes = currentSeries.notes;
            patch.notes = typeof before.notes === 'string' ? before.notes : null;
          }

          await tx.update(voucherSeries).set(patch).where(eq(voucherSeries.id, currentSeries.id));

          revertChanges = {
            before: currentSnapshot,
            after: before,
            revertedAuditId: target.id,
          };
        } else {
          throw new BadRequestException(
            'El registro de auditoría no tiene estado previo reversible.',
          );
        }
      }

      const inserted = await this.record(tx, {
        organizationId,
        entityType: target.entityType,
        entityId: target.entityId,
        action: 'revert',
        changes: revertChanges,
        reason: reason?.trim() || 'Cambio revertido desde Cambios recientes',
        changedBy: userId,
      });

      const [author] = await tx
        .select({ name: user.name })
        .from(user)
        .where(eq(user.id, userId))
        .limit(1);

      return {
        id: inserted.id,
        entityType: inserted.entityType,
        entityId: inserted.entityId,
        action: inserted.action,
        changes: inserted.changes,
        reason: inserted.reason ?? null,
        changedAt: inserted.changedAt.toISOString(),
        changedBy: inserted.changedBy,
        changedByName: author?.name ?? 'Usuario',
        canRevert: true,
      };
    });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
