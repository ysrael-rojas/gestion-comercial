import {
  type Counterparty,
  type CreateCounterpartyBody,
  DOCUMENT_VALIDATION_ERROR_MESSAGES,
  type ListCounterpartiesQuery,
  type ListCounterpartiesResponse,
  type UpdateCounterpartyBody,
} from '@gestion-comercial/contract';
import { type CounterpartyRow, counterparties, withOrganization } from '@gestion-comercial/db';
import {
  isValidCounterpartyDocument,
  normalizeCounterpartyDocument,
} from '@gestion-comercial/domain';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gt, ilike, or, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { isPgUniqueViolation } from '../config/config.mappers.js';
import { DatabaseService } from '../db/database.service.js';

@Injectable()
export class CounterpartiesService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async list(
    tenant: TenantContext,
    query: ListCounterpartiesQuery,
  ): Promise<ListCounterpartiesResponse> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const baseConditions = [eq(counterparties.organizationId, tenant.organizationId)];

      if (query.role === 'customer') {
        baseConditions.push(eq(counterparties.isCustomer, true));
      } else if (query.role === 'supplier') {
        baseConditions.push(eq(counterparties.isSupplier, true));
      }

      if (query.activeOnly === 'true') {
        baseConditions.push(eq(counterparties.isActive, true));
      }

      const rawQ = query.q?.trim();
      if (rawQ) {
        const escaped = rawQ.replace(/[%_\\]/g, (ch) => `\\${ch}`);
        const pattern = `%${escaped}%`;
        const searchClause = or(
          ilike(counterparties.legalName, pattern),
          ilike(counterparties.tradeName, pattern),
          ilike(counterparties.documentNumber, pattern),
        );
        if (searchClause) {
          baseConditions.push(searchClause);
        }
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(counterparties)
        .where(and(...baseConditions));
      const totalCount = countRow?.count ?? 0;

      const isPageMode = query.page !== undefined;
      const conditions = [...baseConditions];

      if (!isPageMode && query.cursor) {
        const pipeIdx = query.cursor.lastIndexOf('|');
        if (pipeIdx > 0) {
          const encodedName = query.cursor.slice(0, pipeIdx);
          const cursorId = query.cursor.slice(pipeIdx + 1);
          const cursorNameLower = decodeURIComponent(encodedName);
          if (cursorId) {
            const lowerLegalName = sql`lower(${counterparties.legalName})`;
            const cursorClause = or(
              gt(lowerLegalName, cursorNameLower),
              and(eq(lowerLegalName, cursorNameLower), gt(counterparties.id, cursorId)),
            );
            if (cursorClause) {
              conditions.push(cursorClause);
            }
          }
        }
      }

      const dirFn = query.sortDir === 'desc' ? desc : asc;
      const orderByClauses = (() => {
        switch (query.sortBy) {
          case 'documentNumber':
            return [dirFn(counterparties.documentNumber), asc(counterparties.id)];
          case 'isActive':
            return [
              dirFn(counterparties.isActive),
              asc(sql`lower(${counterparties.legalName})`),
              asc(counterparties.id),
            ];
          case 'createdAt':
            return [dirFn(counterparties.createdAt), asc(counterparties.id)];
          case 'legalName':
          default:
            return [dirFn(sql`lower(${counterparties.legalName})`), dirFn(counterparties.id)];
        }
      })();

      const baseQuery = tx
        .select()
        .from(counterparties)
        .where(and(...conditions))
        .orderBy(...orderByClauses)
        .limit(query.limit + 1);

      const rows =
        query.page !== undefined
          ? await baseQuery.offset((query.page - 1) * query.limit)
          : await baseQuery;

      const hasMore = rows.length > query.limit;
      const sliced = hasMore ? rows.slice(0, query.limit) : rows;
      const last = sliced[sliced.length - 1];
      const nextCursor =
        hasMore && last ? `${encodeURIComponent(last.legalName.toLowerCase())}|${last.id}` : null;

      return {
        items: sliced.map(mapCounterpartyRow),
        nextCursor,
        totalCount,
      };
    });
  }

  async getById(tenant: TenantContext, id: string): Promise<Counterparty> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const [row] = await tx
        .select()
        .from(counterparties)
        .where(
          and(eq(counterparties.id, id), eq(counterparties.organizationId, tenant.organizationId)),
        )
        .limit(1);

      if (!row) {
        throw new NotFoundException('No encontramos el registro solicitado.');
      }

      return mapCounterpartyRow(row);
    });
  }

  async create(tenant: TenantContext, body: CreateCounterpartyBody): Promise<Counterparty> {
    if (tenant.role === 'seller' && body.isSupplier) {
      throw new ForbiddenException('Tu perfil solo puede registrar clientes.');
    }

    const normalizedDoc = normalizeCounterpartyDocument(body.documentType, body.documentNumber);
    if (!isValidCounterpartyDocument(body.documentType, normalizedDoc)) {
      throw new BadRequestException({
        error: 'Documento inválido',
        message: DOCUMENT_VALIDATION_ERROR_MESSAGES[body.documentType],
        errors: [
          {
            path: 'documentNumber',
            message: DOCUMENT_VALIDATION_ERROR_MESSAGES[body.documentType],
          },
        ],
      });
    }

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        const [existing] = await tx
          .select()
          .from(counterparties)
          .where(
            and(
              eq(counterparties.organizationId, tenant.organizationId),
              eq(counterparties.documentType, body.documentType),
              eq(counterparties.documentNumber, normalizedDoc),
            ),
          )
          .limit(1);

        if (existing) {
          const addsCustomer = body.isCustomer && !existing.isCustomer;
          const addsSupplier = body.isSupplier && !existing.isSupplier;

          if (!addsCustomer && !addsSupplier) {
            throw new ConflictException({
              error: 'Documento duplicado',
              message: `Ya existe un registro con ese documento (${existing.legalName}). Revisa el número o búscalo en la lista.`,
              errors: [
                {
                  path: 'documentNumber',
                  message: `Ya existe un registro con ese documento (${existing.legalName}).`,
                },
              ],
            });
          }

          if (body.unifyIfExists) {
            const [unified] = await tx
              .update(counterparties)
              .set({
                isCustomer: existing.isCustomer || body.isCustomer,
                isSupplier: existing.isSupplier || body.isSupplier,
                tradeName: body.tradeName ?? existing.tradeName,
                address: body.address ?? existing.address,
                email: body.email ?? existing.email,
                phone: body.phone ?? existing.phone,
                paymentTermsDays:
                  body.isSupplier && body.paymentTermsDays > 0
                    ? body.paymentTermsDays
                    : existing.paymentTermsDays,
                isActive: true,
                updatedAt: new Date(),
                updatedBy: tenant.userId,
              })
              .where(
                and(
                  eq(counterparties.id, existing.id),
                  eq(counterparties.organizationId, tenant.organizationId),
                ),
              )
              .returning();

            if (!unified) {
              throw new Error('Failed to unify counterparties row');
            }
            return mapCounterpartyRow(unified);
          }

          const existingRoleLabel = existing.isCustomer ? 'cliente' : 'proveedor';
          const missingRoleLabel = existing.isCustomer ? 'proveedor' : 'cliente';
          throw new ConflictException({
            error: 'Documento ya registrado en otro rol',
            message: `El documento ${normalizedDoc} ya está registrado como ${existingRoleLabel} (${existing.legalName}). Puedes marcarlo también como ${missingRoleLabel} sin crear un duplicado.`,
            errors: [
              {
                path: 'documentNumber',
                message: `Ya existe como ${existingRoleLabel} (${existing.legalName}).`,
              },
            ],
          });
        }

        const [inserted] = await tx
          .insert(counterparties)
          .values({
            organizationId: tenant.organizationId,
            isCustomer: body.isCustomer,
            isSupplier: body.isSupplier,
            documentType: body.documentType,
            documentNumber: normalizedDoc,
            legalName: body.legalName.trim(),
            tradeName: body.tradeName ?? null,
            address: body.address ?? null,
            email: body.email ?? null,
            phone: body.phone ?? null,
            paymentTermsDays: body.paymentTermsDays,
            isActive: true,
            createdBy: tenant.userId,
          })
          .returning();

        if (!inserted) {
          throw new Error('Failed to insert counterparties row');
        }

        return mapCounterpartyRow(inserted);
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException({
          error: 'Documento duplicado',
          message: 'Ya existe un registro con ese tipo y número de documento.',
          errors: [
            {
              path: 'documentNumber',
              message: 'Ya existe un registro con ese tipo y número de documento.',
            },
          ],
        });
      }
      throw error;
    }
  }

  async update(
    tenant: TenantContext,
    id: string,
    body: UpdateCounterpartyBody,
  ): Promise<Counterparty> {
    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        const [existing] = await tx
          .select()
          .from(counterparties)
          .where(
            and(
              eq(counterparties.id, id),
              eq(counterparties.organizationId, tenant.organizationId),
            ),
          )
          .limit(1);

        if (!existing) {
          throw new NotFoundException('No encontramos el registro solicitado.');
        }

        const nextIsCustomer = body.isCustomer ?? existing.isCustomer;
        const nextIsSupplier = body.isSupplier ?? existing.isSupplier;
        if (!nextIsCustomer && !nextIsSupplier) {
          throw new BadRequestException({
            error: 'Rol requerido',
            message: 'El registro debe mantenerse al menos como cliente o como proveedor.',
            errors: [
              {
                path: 'isCustomer',
                message: 'El registro debe mantenerse al menos como cliente o como proveedor.',
              },
            ],
          });
        }

        const nextDocType = body.documentType ?? existing.documentType;
        const rawDocNumber = body.documentNumber ?? existing.documentNumber;
        const normalizedDoc = normalizeCounterpartyDocument(nextDocType, rawDocNumber);
        if (!isValidCounterpartyDocument(nextDocType, normalizedDoc)) {
          throw new BadRequestException({
            error: 'Documento inválido',
            message: DOCUMENT_VALIDATION_ERROR_MESSAGES[nextDocType],
            errors: [
              {
                path: 'documentNumber',
                message: DOCUMENT_VALIDATION_ERROR_MESSAGES[nextDocType],
              },
            ],
          });
        }

        const [updated] = await tx
          .update(counterparties)
          .set({
            isCustomer: nextIsCustomer,
            isSupplier: nextIsSupplier,
            documentType: nextDocType,
            documentNumber: normalizedDoc,
            legalName: body.legalName !== undefined ? body.legalName.trim() : existing.legalName,
            tradeName: body.tradeName !== undefined ? body.tradeName : existing.tradeName,
            address: body.address !== undefined ? body.address : existing.address,
            email: body.email !== undefined ? body.email : existing.email,
            phone: body.phone !== undefined ? body.phone : existing.phone,
            paymentTermsDays: body.paymentTermsDays ?? existing.paymentTermsDays,
            isActive: body.isActive ?? existing.isActive,
            updatedAt: new Date(),
            updatedBy: tenant.userId,
          })
          .where(
            and(
              eq(counterparties.id, id),
              eq(counterparties.organizationId, tenant.organizationId),
            ),
          )
          .returning();

        if (!updated) {
          throw new NotFoundException('No encontramos el registro solicitado.');
        }

        return mapCounterpartyRow(updated);
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException({
          error: 'Documento duplicado',
          message: 'Ya existe otro registro con ese tipo y número de documento.',
          errors: [
            {
              path: 'documentNumber',
              message: 'Ya existe otro registro con ese tipo y número de documento.',
            },
          ],
        });
      }
      throw error;
    }
  }
}

function mapCounterpartyRow(row: CounterpartyRow): Counterparty {
  return {
    id: row.id,
    organizationId: row.organizationId,
    isCustomer: row.isCustomer,
    isSupplier: row.isSupplier,
    documentType: row.documentType,
    documentNumber: row.documentNumber,
    legalName: row.legalName,
    tradeName: row.tradeName ?? null,
    address: row.address ?? null,
    email: row.email ?? null,
    phone: row.phone ?? null,
    paymentTermsDays: row.paymentTermsDays,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
    updatedBy: row.updatedBy ?? null,
  };
}
