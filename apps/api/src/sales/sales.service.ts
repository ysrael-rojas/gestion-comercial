import type {
  CheckSaleNumberQuery,
  CheckSaleNumberResponse,
  CreateSaleBody,
  CreateSaleResponse,
  ListSalesQuery,
  ListSalesResponse,
  PaymentObligation,
  Sale,
  SaleDetail,
  SaleFormContextResponse,
  SaleNumberWarning,
  SalePaymentStatus,
  VoidGapSaleBody,
  VoidSaleBody,
} from '@gestion-comercial/contract';
import {
  type CounterpartyRow,
  counterparties,
  legalThresholds,
  type OrganizationTx,
  organizations,
  type PaymentObligationRow,
  paymentAllocations,
  paymentObligations,
  payments,
  type SaleRow,
  sales,
  taxRates,
  user,
  type VoucherSeriesRow,
  voucherSeries,
  withOrganization,
} from '@gestion-comercial/db';
import {
  assertInstallmentsSumEqualsTotal,
  buildInstallmentScheduleByDueDate,
  businessDate,
  convertToPen,
  DEFAULT_IGV_RATE,
  deriveSaleAmounts,
  evaluateUnidentifiedBoleta,
  formatVoucherId,
  type LegalThresholdRuleInput,
  Money,
  nextCorrelativo,
  normalizeSeriesCode,
  parseExchangeRate,
  type VoucherType,
} from '@gestion-comercial/domain';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { isPgUniqueViolation, mapVoucherSeries } from '../config/config.mappers.js';
import { DatabaseService } from '../db/database.service.js';

const VOUCHER_DUPLICATE_ARTICLE: Record<VoucherType, string> = {
  '01': 'una factura',
  '03': 'una boleta de venta',
  '07': 'una nota de crédito',
  '08': 'una nota de débito',
  '12': 'un ticket',
};

function formatDisplayDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

@Injectable()
export class SalesService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async getFormContext(tenant: TenantContext): Promise<SaleFormContextResponse> {
    const today = businessDate();

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const [org] = await tx
        .select({ defaultVoucherType: organizations.defaultVoucherType })
        .from(organizations)
        .where(eq(organizations.id, tenant.organizationId))
        .limit(1);

      const activeIgvRate = await this.resolveIgvRateForDate(tx, today, true);

      const [boletaThreshold] = await tx
        .select({ amount: legalThresholds.amount })
        .from(legalThresholds)
        .where(
          and(
            eq(legalThresholds.kind, 'unidentified_boleta'),
            eq(legalThresholds.currency, 'PEN'),
            lte(legalThresholds.validFrom, today),
            or(isNull(legalThresholds.validTo), gte(legalThresholds.validTo, today)),
          ),
        )
        .orderBy(desc(legalThresholds.validFrom))
        .limit(1);

      const seriesRows = await tx
        .select()
        .from(voucherSeries)
        .where(eq(voucherSeries.organizationId, tenant.organizationId))
        .orderBy(
          asc(voucherSeries.voucherType),
          desc(voucherSeries.isDefault),
          desc(voucherSeries.validFrom),
          asc(voucherSeries.series),
        );

      const filteredSeries =
        tenant.role === 'seller'
          ? seriesRows.filter((row) => row.validTo === null && row.numberingMode === 'auto')
          : seriesRows;

      if (tenant.role !== 'accountant') {
        const [existingUnid] = await tx
          .select({ id: counterparties.id })
          .from(counterparties)
          .where(
            and(
              eq(counterparties.organizationId, tenant.organizationId),
              eq(counterparties.documentType, '0'),
              eq(counterparties.isCustomer, true),
            ),
          )
          .limit(1);

        if (!existingUnid) {
          await tx
            .insert(counterparties)
            .values({
              organizationId: tenant.organizationId,
              isCustomer: true,
              isSupplier: false,
              documentType: '0',
              documentNumber: '00000000',
              legalName: 'Sin identificar',
              isActive: true,
              createdBy: tenant.userId,
            })
            .onConflictDoNothing();
        }
      }

      return {
        today,
        defaultVoucherType: org?.defaultVoucherType ?? '03',
        activeIgvRate,
        unidentifiedBoletaThreshold: boletaThreshold?.amount ?? null,
        canLoadHistorical: tenant.ability.can('create', 'HistoricalSale'),
        canVoid: tenant.ability.can('void', 'Sale'),
        series: filteredSeries.map(mapVoucherSeries),
      };
    });
  }

  async checkNumber(
    tenant: TenantContext,
    query: CheckSaleNumberQuery,
  ): Promise<CheckSaleNumberResponse> {
    const normalizedSeries = normalizeSeriesCode(query.series);

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      return this.evaluateNumber(
        tx,
        tenant.organizationId,
        query.voucherType,
        normalizedSeries,
        query.correlativo,
      );
    });
  }

  async list(tenant: TenantContext, query: ListSalesQuery): Promise<ListSalesResponse> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const today = businessDate();
      const baseConditions = [eq(sales.organizationId, tenant.organizationId)];

      if (tenant.role === 'seller') {
        baseConditions.push(eq(sales.createdBy, tenant.userId));
      }

      if (query.from) {
        baseConditions.push(gte(sales.issueDate, query.from));
      }
      if (query.to) {
        baseConditions.push(lte(sales.issueDate, query.to));
      }
      if (query.status) {
        baseConditions.push(eq(sales.status, query.status));
      }
      if (query.paymentCondition) {
        baseConditions.push(eq(sales.paymentCondition, query.paymentCondition));
      }

      const rawQ = query.q?.trim();
      if (rawQ) {
        const escaped = rawQ.replace(/[%_\\]/g, (ch) => `\\${ch}`);
        const pattern = `%${escaped}%`;
        const numericOnly = rawQ.replace(/^0+/, '');
        const numericCorrelativo = /^\d+$/.test(numericOnly)
          ? Number.parseInt(numericOnly, 10)
          : NaN;
        const formattedVoucherExpr = sql`(${sales.series} || '-' || lpad(${sales.correlativo}::text, 8, '0'))`;
        const shortVoucherExpr = sql`(${sales.series} || '-' || ${sales.correlativo}::text)`;

        const searchParts = [
          ilike(counterparties.legalName, pattern),
          ilike(counterparties.tradeName, pattern),
          ilike(counterparties.documentNumber, pattern),
          ilike(sales.notes, pattern),
          ilike(sales.series, pattern),
          sql`${formattedVoucherExpr} ILIKE ${pattern}`,
          sql`${shortVoucherExpr} ILIKE ${pattern}`,
        ];
        if (Number.isInteger(numericCorrelativo) && numericCorrelativo > 0) {
          searchParts.push(eq(sales.correlativo, numericCorrelativo));
        }

        const searchClause = or(...searchParts);
        if (searchClause) {
          baseConditions.push(searchClause);
        }
      }

      const isPageMode = query.page !== undefined;
      const conditions = [...baseConditions];

      if (!isPageMode && query.cursor) {
        const pipeIdx = query.cursor.lastIndexOf('|');
        if (pipeIdx > 0) {
          const cursorDate = query.cursor.slice(0, pipeIdx);
          const cursorId = query.cursor.slice(pipeIdx + 1);
          if (/^\d{4}-\d{2}-\d{2}$/.test(cursorDate) && cursorId) {
            const cursorClause = or(
              lt(sales.issueDate, cursorDate),
              and(eq(sales.issueDate, cursorDate), lt(sales.id, cursorId)),
            );
            if (cursorClause) {
              conditions.push(cursorClause);
            }
          }
        }
      }

      const dirFn = query.sortDir === 'asc' ? asc : desc;
      const orderByClauses = (() => {
        switch (query.sortBy) {
          case 'voucherNumber':
            return [dirFn(sales.series), dirFn(sales.correlativo), desc(sales.id)];
          case 'counterparty':
            return [
              dirFn(sql`coalesce(lower(${counterparties.legalName}), '')`),
              desc(sales.issueDate),
              desc(sales.id),
            ];
          case 'total':
            return [dirFn(sales.total), desc(sales.issueDate), desc(sales.id)];
          case 'status':
            return [dirFn(sales.status), desc(sales.issueDate), desc(sales.id)];
          default:
            return [dirFn(sales.issueDate), dirFn(sales.id)];
        }
      })();

      const offset = query.page !== undefined ? (query.page - 1) * query.limit : 0;

      if (query.paymentStatus) {
        const allRows = await tx
          .select({
            sale: sales,
            counterparty: counterparties,
            createdByName: user.name,
          })
          .from(sales)
          .leftJoin(counterparties, eq(sales.counterpartyId, counterparties.id))
          .leftJoin(user, eq(sales.createdBy, user.id))
          .where(and(...conditions))
          .orderBy(...orderByClauses);

        const summaries = await this.loadPaymentSummariesForSales(
          tx,
          tenant.organizationId,
          allRows.map((r) => r.sale),
          today,
        );

        const filtered = allRows
          .map((r) => mapSaleRow(r.sale, r.counterparty, r.createdByName, summaries.get(r.sale.id)))
          .filter((item) => item.paymentStatus === query.paymentStatus);

        const totalCount = filtered.length;
        const pageRows = isPageMode
          ? filtered.slice(offset, offset + query.limit)
          : filtered.slice(0, query.limit);
        const hasMore = isPageMode
          ? offset + pageRows.length < totalCount
          : filtered.length > query.limit;
        const last = pageRows[pageRows.length - 1];
        const nextCursor = hasMore && last ? `${last.issueDate}|${last.id}` : null;

        return {
          items: pageRows,
          nextCursor,
          totalCount,
        };
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(sales)
        .leftJoin(counterparties, eq(sales.counterpartyId, counterparties.id))
        .where(and(...baseConditions));
      const totalCount = countRow?.count ?? 0;

      const baseQuery = tx
        .select({
          sale: sales,
          counterparty: counterparties,
          createdByName: user.name,
        })
        .from(sales)
        .leftJoin(counterparties, eq(sales.counterpartyId, counterparties.id))
        .leftJoin(user, eq(sales.createdBy, user.id))
        .where(and(...conditions))
        .orderBy(...orderByClauses)
        .limit(query.limit + 1);

      const rows = isPageMode ? await baseQuery.offset(offset) : await baseQuery;

      const summaries = await this.loadPaymentSummariesForSales(
        tx,
        tenant.organizationId,
        rows.map((r) => r.sale),
        today,
      );

      const mapped = rows.map((r) =>
        mapSaleRow(r.sale, r.counterparty, r.createdByName, summaries.get(r.sale.id)),
      );

      const hasMore = mapped.length > query.limit;
      const items = hasMore ? mapped.slice(0, query.limit) : mapped;
      const last = items[items.length - 1];
      const nextCursor = hasMore && last ? `${last.issueDate}|${last.id}` : null;

      return {
        items,
        nextCursor,
        totalCount,
      };
    });
  }

  async getById(tenant: TenantContext, id: string): Promise<SaleDetail> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const today = businessDate();
      const [row] = await tx
        .select({
          sale: sales,
          counterparty: counterparties,
          createdByName: user.name,
        })
        .from(sales)
        .leftJoin(counterparties, eq(sales.counterpartyId, counterparties.id))
        .leftJoin(user, eq(sales.createdBy, user.id))
        .where(and(eq(sales.id, id), eq(sales.organizationId, tenant.organizationId)))
        .limit(1);

      if (!row) {
        throw new NotFoundException('No encontramos el comprobante solicitado.');
      }

      if (tenant.role === 'seller' && row.sale.createdBy !== tenant.userId) {
        throw new ForbiddenException('Solo puedes ver las ventas que registraste.');
      }

      const summaries = await this.loadPaymentSummariesForSales(
        tx,
        tenant.organizationId,
        [row.sale],
        today,
      );
      const summary = summaries.get(row.sale.id);

      return {
        ...mapSaleRow(row.sale, row.counterparty, row.createdByName, summary),
        obligations: summary?.obligations ?? [],
      };
    });
  }

  async create(
    tenant: TenantContext,
    body: CreateSaleBody,
    rawIdempotencyKey?: string,
  ): Promise<CreateSaleResponse> {
    if (body.origin === 'external' && !tenant.ability.can('create', 'HistoricalSale')) {
      throw new ForbiddenException(
        'Tu perfil no tiene permiso para cargar comprobantes históricos.',
      );
    }

    const idempotencyKey = rawIdempotencyKey?.trim() || null;
    if (idempotencyKey && idempotencyKey.length > 128) {
      throw new BadRequestException('La clave Idempotency-Key no puede exceder 128 caracteres.');
    }

    const today = businessDate();

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant.organizationId}, 4004))`,
        );

        if (idempotencyKey) {
          const replay = await this.findSaleReplayByIdempotencyKey(
            tx,
            tenant,
            idempotencyKey,
            body,
            today,
          );
          if (replay) {
            return replay;
          }
        }

        const [customer] = await tx
          .select()
          .from(counterparties)
          .where(
            and(
              eq(counterparties.id, body.counterpartyId),
              eq(counterparties.organizationId, tenant.organizationId),
            ),
          )
          .limit(1);

        if (!customer?.isCustomer) {
          throw new BadRequestException({
            error: 'Cliente inválido',
            message: 'Selecciona un cliente válido registrado en tu empresa.',
            errors: [{ path: 'counterpartyId', message: 'Selecciona un cliente válido.' }],
          });
        }

        if (body.origin === 'this_system' && !customer.isActive) {
          throw new BadRequestException({
            error: 'Cliente inactivo',
            message: 'El cliente elegido está desactivado. Actívalo o elige otro cliente.',
            errors: [{ path: 'counterpartyId', message: 'El cliente está desactivado.' }],
          });
        }

        if (body.voucherType === '01' && customer.documentType !== '6') {
          throw new BadRequestException({
            error: 'Cliente sin RUC',
            message: 'Para emitir una factura, el cliente debe tener un RUC válido.',
            errors: [
              {
                path: 'counterpartyId',
                message: 'Para emitir una factura, el cliente debe tener RUC.',
              },
            ],
          });
        }

        if (body.paymentCondition === 'credit' && customer.documentType === '0') {
          throw new BadRequestException({
            error: 'Cliente requerido para crédito',
            message:
              'Para emitir un comprobante al crédito debes seleccionar un cliente identificado con DNI, RUC, carné o pasaporte.',
            errors: [
              {
                path: 'counterpartyId',
                message: 'Elige un cliente identificado para vender al crédito.',
              },
            ],
          });
        }

        const issueDate = body.origin === 'this_system' ? today : (body.issueDate ?? today);
        if (issueDate > today) {
          throw new BadRequestException({
            error: 'Fecha inválida',
            message: `La fecha de emisión (${issueDate}) no puede ser posterior a hoy (${today}).`,
            errors: [{ path: 'issueDate', message: 'La fecha no puede ser futura.' }],
          });
        }

        const igvRate = await this.resolveIgvRateForDate(tx, issueDate);
        const derived = deriveSaleAmounts({
          amount: body.amount,
          includesIgv: body.includesIgv,
          igvRate,
        });

        let normalizedExchangeRate: string | null = null;
        if (body.currency === 'USD') {
          if (!body.exchangeRate) {
            throw new BadRequestException('Ingresa el tipo de cambio para ventas en dólares.');
          }
          normalizedExchangeRate = parseExchangeRate(body.exchangeRate);
        }

        const totalPen =
          body.currency === 'USD' && normalizedExchangeRate
            ? convertToPen(derived.total, normalizedExchangeRate).toFixed()
            : derived.total;

        if (
          body.origin === 'this_system' &&
          body.voucherType === '03' &&
          customer.documentType === '0'
        ) {
          const thresholds = await this.loadActiveThresholds(tx, issueDate);
          const boletaCheck = evaluateUnidentifiedBoleta({
            amountPen: totalPen,
            documentType: customer.documentType,
            thresholds,
            issueDate,
          });
          if (!boletaCheck.isAllowed) {
            throw new BadRequestException({
              error: 'Cliente requerido',
              message: `Para boletas desde S/ ${boletaCheck.thresholdAmount} elige o registra un cliente con DNI o RUC.`,
              errors: [
                {
                  path: 'counterpartyId',
                  message: `Identifica al cliente con DNI o RUC desde S/ ${boletaCheck.thresholdAmount}.`,
                },
              ],
            });
          }
        }

        let effectiveCreditDueDate: string | null = null;
        let effectiveInstallmentCount = 1;
        let installmentSchedule: Array<{ dueDate: string; amount: string }>;

        if (body.paymentCondition === 'cash') {
          if (body.creditDueDate || (body.installmentCount ?? 1) > 1) {
            throw new BadRequestException(
              'Las ventas al contado no tienen fecha límite de crédito ni cuotas.',
            );
          }
          if (body.installments && body.installments.length > 1) {
            throw new BadRequestException('Las ventas al contado no se dividen en cuotas.');
          }
          installmentSchedule = [{ dueDate: issueDate, amount: derived.total }];
        } else {
          const creditDueDate = body.creditDueDate ?? null;
          if (!creditDueDate) {
            throw new BadRequestException({
              error: 'Fecha límite requerida',
              message: 'Ingresa la fecha límite de pago para ventas al crédito.',
              errors: [{ path: 'creditDueDate', message: 'Ingresa la fecha límite de pago.' }],
            });
          }
          if (creditDueDate < issueDate) {
            throw new BadRequestException({
              error: 'Fecha límite inválida',
              message: 'La fecha límite de pago no puede ser anterior a la fecha de emisión.',
              errors: [
                {
                  path: 'creditDueDate',
                  message: 'La fecha límite debe ser igual o posterior a la emisión.',
                },
              ],
            });
          }

          if (body.installments && body.installments.length > 0) {
            if (
              body.installmentCount !== undefined &&
              body.installments.length !== body.installmentCount
            ) {
              throw new BadRequestException(
                'La cantidad de cuotas no coincide con el número indicado.',
              );
            }
            try {
              assertInstallmentsSumEqualsTotal(derived.total, body.installments);
            } catch (err) {
              throw new BadRequestException(
                err instanceof Error
                  ? err.message
                  : 'La suma de las cuotas debe coincidir con el total.',
              );
            }
            for (let i = 0; i < body.installments.length; i += 1) {
              const item = body.installments[i];
              if (!item) continue;
              if (item.dueDate < issueDate || item.dueDate > creditDueDate) {
                throw new BadRequestException({
                  error: 'Fecha de cuota fuera de rango',
                  message: `La cuota #${i + 1} debe vencer entre ${issueDate} y ${creditDueDate}.`,
                  errors: [
                    {
                      path: `installments.${i}.dueDate`,
                      message: 'Fecha de cuota fuera del rango permitido.',
                    },
                  ],
                });
              }
            }
            installmentSchedule = body.installments.map((item) => ({
              dueDate: item.dueDate,
              amount: Money.fromString(item.amount).toFixed(),
            }));
          } else {
            const count = body.installmentCount ?? 1;
            try {
              installmentSchedule = buildInstallmentScheduleByDueDate({
                total: derived.total,
                count,
                issueDate,
                finalDueDate: creditDueDate,
              }).map((item) => ({ dueDate: item.dueDate, amount: item.amount }));
            } catch (err) {
              throw new BadRequestException(
                err instanceof Error ? err.message : 'No pudimos calcular el cronograma de cuotas.',
              );
            }
          }

          effectiveCreditDueDate = creditDueDate;
          effectiveInstallmentCount = installmentSchedule.length;
        }

        let assignedSeries: string;
        let assignedCorrelativo: number;
        let warnings: SaleNumberWarning[] = [];

        if (body.origin === 'this_system') {
          const seriesCondition = body.voucherSeriesId
            ? and(
                eq(voucherSeries.id, body.voucherSeriesId),
                eq(voucherSeries.organizationId, tenant.organizationId),
                eq(voucherSeries.voucherType, body.voucherType),
              )
            : and(
                eq(voucherSeries.organizationId, tenant.organizationId),
                eq(voucherSeries.voucherType, body.voucherType),
                eq(voucherSeries.isDefault, true),
                isNull(voucherSeries.validTo),
              );

          const [seriesRow] = await tx
            .select()
            .from(voucherSeries)
            .where(seriesCondition)
            .for('update')
            .limit(1);

          if (!seriesRow) {
            throw new ConflictException(
              'No tienes una serie activa predeterminada para este tipo de comprobante. Configúrala en Configuración → Comprobantes.',
            );
          }

          if (seriesRow.validTo !== null) {
            throw new ConflictException(
              `La serie ${seriesRow.series.trim()} está cerrada y no permite emitir ventas nuevas.`,
            );
          }

          assignedSeries = seriesRow.series.trim();

          if (seriesRow.numberingMode === 'auto') {
            assignedCorrelativo = nextCorrelativo(
              seriesRow.lastUsedCorrelativo,
              seriesRow.startingCorrelativo,
            );
            await tx
              .update(voucherSeries)
              .set({
                lastUsedCorrelativo: assignedCorrelativo,
                updatedAt: new Date(),
                updatedBy: tenant.userId,
              })
              .where(eq(voucherSeries.id, seriesRow.id));
          } else {
            if (body.correlativo === undefined) {
              throw new BadRequestException({
                error: 'Número requerido',
                message: 'La serie seleccionada usa numeración manual. Ingresa el número.',
                errors: [{ path: 'correlativo', message: 'Ingresa el número del comprobante.' }],
              });
            }
            const check = await this.evaluateNumber(
              tx,
              tenant.organizationId,
              body.voucherType,
              assignedSeries,
              body.correlativo,
              seriesRow,
            );
            if (check.isDuplicate) {
              throw new ConflictException(check.blockingError ?? 'Este número ya está registrado.');
            }
            assignedCorrelativo = body.correlativo;
            warnings = check.warnings;

            if (assignedCorrelativo > seriesRow.lastUsedCorrelativo) {
              await tx
                .update(voucherSeries)
                .set({
                  lastUsedCorrelativo: assignedCorrelativo,
                  updatedAt: new Date(),
                  updatedBy: tenant.userId,
                })
                .where(eq(voucherSeries.id, seriesRow.id));
            }
          }
        } else {
          if (!body.series || body.correlativo === undefined) {
            throw new BadRequestException(
              'Los comprobantes históricos requieren serie, número y fecha de emisión.',
            );
          }
          assignedSeries = normalizeSeriesCode(body.series);
          assignedCorrelativo = body.correlativo;

          const [seriesRow] = await tx
            .select()
            .from(voucherSeries)
            .where(
              and(
                eq(voucherSeries.organizationId, tenant.organizationId),
                eq(voucherSeries.voucherType, body.voucherType),
                eq(voucherSeries.series, assignedSeries),
              ),
            )
            .for('update')
            .limit(1);

          const check = await this.evaluateNumber(
            tx,
            tenant.organizationId,
            body.voucherType,
            assignedSeries,
            assignedCorrelativo,
            seriesRow,
          );
          if (check.isDuplicate) {
            throw new ConflictException(check.blockingError ?? 'Este número ya está registrado.');
          }
          warnings = check.warnings;

          if (seriesRow && assignedCorrelativo > seriesRow.lastUsedCorrelativo) {
            await tx
              .update(voucherSeries)
              .set({
                lastUsedCorrelativo: assignedCorrelativo,
                updatedAt: new Date(),
                updatedBy: tenant.userId,
              })
              .where(eq(voucherSeries.id, seriesRow.id));
          }
        }

        const nextInternalNumber = await this.nextInternalNumber(tx, tenant.organizationId);
        const sunatStatus =
          body.origin === 'this_system' ? 'not_applicable' : (body.sunatStatus ?? 'accepted');
        const status = sunatStatus === 'voided' ? 'voided' : 'confirmed';

        const [created] = await tx
          .insert(sales)
          .values({
            organizationId: tenant.organizationId,
            internalNumber: nextInternalNumber,
            voucherType: body.voucherType,
            series: assignedSeries,
            correlativo: assignedCorrelativo,
            issueDate,
            counterpartyId: customer.id,
            currency: body.currency,
            exchangeRate: normalizedExchangeRate,
            subtotal: derived.subtotal,
            discountAmount: derived.discountAmount,
            igvRate: derived.igvRate,
            igvAmount: derived.igvAmount,
            otherTaxesAmount: derived.otherTaxesAmount,
            total: derived.total,
            paymentCondition: body.paymentCondition,
            creditDueDate: effectiveCreditDueDate,
            installmentCount: effectiveInstallmentCount,
            status,
            idempotencyKey,
            notes: body.notes ?? null,
            origin: body.origin,
            sunatStatus,
            createdBy: tenant.userId,
          })
          .returning();

        if (!created) {
          throw new Error('Failed to insert sale');
        }

        let createdObligations: PaymentObligation[] = [];
        if (status !== 'voided') {
          const insertedObligations = await tx
            .insert(paymentObligations)
            .values(
              installmentSchedule.map((item) => ({
                organizationId: tenant.organizationId,
                kind: 'receivable' as const,
                saleId: created.id,
                purchaseId: null,
                dueDate: item.dueDate,
                expectedAmount: item.amount,
                status: 'pending' as const,
                createdBy: tenant.userId,
              })),
            )
            .returning();

          createdObligations = insertedObligations.map((ob) => mapSaleObligationRow(ob, '0.00'));
        }

        const saleDto = mapSaleRow(created, customer, tenant.userName, {
          paidAmount: '0.00',
          paymentStatus:
            status === 'voided'
              ? 'voided'
              : createdObligations.some((ob) => ob.dueDate < today)
                ? 'overdue'
                : 'pending',
        });
        return {
          ...saleDto,
          obligations: createdObligations,
          warnings,
        };
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException(
          'Ya existe un comprobante registrado con esa serie y número. Revisa el número e inténtalo de nuevo.',
        );
      }
      throw error;
    }
  }

  async voidGap(tenant: TenantContext, body: VoidGapSaleBody): Promise<Sale> {
    const normalizedSeries = normalizeSeriesCode(body.series);
    const today = businessDate();
    const issueDate = body.issueDate ?? today;

    if (issueDate > today) {
      throw new BadRequestException(
        `La fecha (${issueDate}) no puede ser posterior a hoy (${today}).`,
      );
    }

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant.organizationId}, 4004))`,
        );

        const [seriesRow] = await tx
          .select()
          .from(voucherSeries)
          .where(
            and(
              eq(voucherSeries.organizationId, tenant.organizationId),
              eq(voucherSeries.voucherType, body.voucherType),
              eq(voucherSeries.series, normalizedSeries),
            ),
          )
          .for('update')
          .limit(1);

        const check = await this.evaluateNumber(
          tx,
          tenant.organizationId,
          body.voucherType,
          normalizedSeries,
          body.correlativo,
          seriesRow,
        );
        if (check.isDuplicate) {
          throw new ConflictException(
            check.blockingError ?? 'Ese comprobante ya se encuentra registrado.',
          );
        }

        const igvRate = await this.resolveIgvRateForDate(tx, issueDate, true);
        const nextInternalNumber = await this.nextInternalNumber(tx, tenant.organizationId);

        if (seriesRow && body.correlativo > seriesRow.lastUsedCorrelativo) {
          await tx
            .update(voucherSeries)
            .set({
              lastUsedCorrelativo: body.correlativo,
              updatedAt: new Date(),
              updatedBy: tenant.userId,
            })
            .where(eq(voucherSeries.id, seriesRow.id));
        }

        const [created] = await tx
          .insert(sales)
          .values({
            organizationId: tenant.organizationId,
            internalNumber: nextInternalNumber,
            voucherType: body.voucherType,
            series: normalizedSeries,
            correlativo: body.correlativo,
            issueDate,
            counterpartyId: null,
            currency: 'PEN',
            exchangeRate: null,
            subtotal: '0.00',
            discountAmount: '0.00',
            igvRate,
            igvAmount: '0.00',
            otherTaxesAmount: '0.00',
            total: '0.00',
            paymentCondition: 'cash',
            creditDueDate: null,
            installmentCount: 1,
            status: 'voided',
            notes: body.notes ?? 'Anulado de relleno (hueco histórico)',
            origin: 'external',
            sunatStatus: 'voided',
            createdBy: tenant.userId,
          })
          .returning();

        if (!created) {
          throw new Error('Failed to create void-gap sale');
        }

        return mapSaleRow(created, null, tenant.userName);
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new ConflictException('Ese número de comprobante ya fue ocupado anteriormente.');
      }
      throw error;
    }
  }

  async voidSale(tenant: TenantContext, id: string, body: VoidSaleBody): Promise<Sale> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(sales)
        .where(and(eq(sales.id, id), eq(sales.organizationId, tenant.organizationId)))
        .for('update')
        .limit(1);

      if (!existing) {
        throw new NotFoundException('No encontramos el comprobante solicitado.');
      }

      if (existing.status === 'voided') {
        throw new ConflictException('Este comprobante ya fue anulado anteriormente.');
      }

      const [activePayment] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(
          and(
            eq(payments.organizationId, tenant.organizationId),
            eq(payments.status, 'settled'),
            or(
              eq(payments.saleId, existing.id),
              sql`EXISTS (
                SELECT 1
                FROM payment_allocations pa
                INNER JOIN payment_obligations po ON po.id = pa.obligation_id
                WHERE pa.payment_id = ${payments.id}
                  AND po.organization_id = ${tenant.organizationId}
                  AND po.sale_id = ${existing.id}
              )`,
            ),
          ),
        )
        .limit(1);

      if (activePayment) {
        throw new ConflictException(
          'Primero revierte los cobros de esta venta antes de anular el comprobante.',
        );
      }

      const trimmedReason = body.reason?.trim();
      const nextNotes = trimmedReason
        ? existing.notes
          ? `${existing.notes}\nAnulación: ${trimmedReason}`
          : `Anulación: ${trimmedReason}`
        : existing.notes;

      const nextSunatStatus =
        existing.sunatStatus === 'not_applicable' ? 'not_applicable' : 'voided';

      await tx
        .update(sales)
        .set({
          status: 'voided',
          sunatStatus: nextSunatStatus,
          notes: nextNotes,
          updatedAt: new Date(),
          updatedBy: tenant.userId,
        })
        .where(eq(sales.id, existing.id));

      const [updatedRow] = await tx
        .select({
          sale: sales,
          counterparty: counterparties,
          createdByName: user.name,
        })
        .from(sales)
        .leftJoin(counterparties, eq(sales.counterpartyId, counterparties.id))
        .leftJoin(user, eq(sales.createdBy, user.id))
        .where(eq(sales.id, existing.id))
        .limit(1);

      if (!updatedRow) {
        throw new NotFoundException('No pudimos cargar el comprobante actualizado.');
      }

      return mapSaleRow(updatedRow.sale, updatedRow.counterparty, updatedRow.createdByName, {
        paidAmount: '0.00',
        paymentStatus: 'voided',
      });
    });
  }

  private async findSaleReplayByIdempotencyKey(
    tx: OrganizationTx,
    tenant: TenantContext,
    idempotencyKey: string,
    body: CreateSaleBody,
    today: string,
  ): Promise<CreateSaleResponse | null> {
    const [existing] = await tx
      .select()
      .from(sales)
      .where(
        and(
          eq(sales.organizationId, tenant.organizationId),
          eq(sales.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);

    if (!existing) {
      return null;
    }

    const derived = deriveSaleAmounts({
      amount: body.amount,
      includesIgv: body.includesIgv,
      igvRate: existing.igvRate,
    });
    const seriesMatches =
      body.origin !== 'external' ||
      ((body.series ? normalizeSeriesCode(body.series) : null) === existing.series &&
        (body.correlativo ?? null) === existing.correlativo);

    if (
      existing.voucherType !== body.voucherType ||
      existing.counterpartyId !== body.counterpartyId ||
      existing.currency.trim() !== body.currency ||
      existing.total !== derived.total ||
      existing.paymentCondition !== body.paymentCondition ||
      existing.origin !== body.origin ||
      !seriesMatches
    ) {
      throw new ConflictException(
        'Esta clave de idempotencia ya fue usada para registrar otra venta distinta.',
      );
    }

    const [customer] = existing.counterpartyId
      ? await tx
          .select()
          .from(counterparties)
          .where(
            and(
              eq(counterparties.id, existing.counterpartyId),
              eq(counterparties.organizationId, tenant.organizationId),
            ),
          )
          .limit(1)
      : [];

    const existingObligations = await tx
      .select()
      .from(paymentObligations)
      .where(
        and(
          eq(paymentObligations.organizationId, tenant.organizationId),
          eq(paymentObligations.saleId, existing.id),
        ),
      )
      .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id));

    const mappedObligations = existingObligations.map((ob) => mapSaleObligationRow(ob, '0.00'));
    const saleDto = mapSaleRow(existing, customer ?? null, tenant.userName, {
      paidAmount: '0.00',
      paymentStatus:
        existing.status === 'voided'
          ? 'voided'
          : mappedObligations.some((ob) => ob.dueDate < today)
            ? 'overdue'
            : 'pending',
    });

    return {
      ...saleDto,
      obligations: mappedObligations,
      warnings: [],
    };
  }

  private async loadActiveThresholds(
    tx: OrganizationTx,
    onDate: string,
  ): Promise<LegalThresholdRuleInput[]> {
    const rows = await tx
      .select()
      .from(legalThresholds)
      .where(
        and(
          lte(legalThresholds.validFrom, onDate),
          or(isNull(legalThresholds.validTo), gte(legalThresholds.validTo, onDate)),
        ),
      )
      .orderBy(desc(legalThresholds.validFrom));

    return rows.map((row) => ({
      kind: row.kind,
      amount: row.amount,
      currency: row.currency.trim() === 'USD' ? 'USD' : 'PEN',
      validFrom: row.validFrom,
      validTo: row.validTo ?? null,
      legalReference: row.legalReference,
    }));
  }

  private async loadPaymentSummariesForSales(
    tx: OrganizationTx,
    organizationId: string,
    saleRows: SaleRow[],
    today: string,
  ): Promise<
    Map<
      string,
      {
        paidAmount: string;
        paymentStatus: SalePaymentStatus;
        obligations: PaymentObligation[];
      }
    >
  > {
    const result = new Map<
      string,
      {
        paidAmount: string;
        paymentStatus: SalePaymentStatus;
        obligations: PaymentObligation[];
      }
    >();
    if (saleRows.length === 0) return result;

    const saleIds = saleRows.map((s) => s.id);
    const obligationRows = await tx
      .select()
      .from(paymentObligations)
      .where(
        and(
          eq(paymentObligations.organizationId, organizationId),
          inArray(paymentObligations.saleId, saleIds),
        ),
      )
      .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id));

    const obIds = obligationRows.map((o) => o.id);
    const settledByObligation = new Map<string, string>();
    if (obIds.length > 0) {
      const allocSums = await tx
        .select({
          obligationId: paymentAllocations.obligationId,
          total: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)::numeric(16,2)::text`,
        })
        .from(paymentAllocations)
        .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
        .where(and(inArray(paymentAllocations.obligationId, obIds), eq(payments.status, 'settled')))
        .groupBy(paymentAllocations.obligationId);

      for (const row of allocSums) {
        settledByObligation.set(row.obligationId, Money.fromString(row.total).toFixed());
      }
    }

    const obsBySale = new Map<string, PaymentObligationRow[]>();
    for (const ob of obligationRows) {
      if (!ob.saleId) continue;
      const list = obsBySale.get(ob.saleId) ?? [];
      list.push(ob);
      obsBySale.set(ob.saleId, list);
    }

    for (const sale of saleRows) {
      const rowsForSale = obsBySale.get(sale.id) ?? [];
      const mappedObs = rowsForSale.map((ob) =>
        mapSaleObligationRow(ob, settledByObligation.get(ob.id) ?? '0.00'),
      );

      let totalPaid = Money.zero();
      let hasOverdue = false;
      for (const ob of mappedObs) {
        totalPaid = totalPaid.add(Money.fromString(ob.settledAmount));
        if (ob.status !== 'settled' && ob.dueDate < today) {
          hasOverdue = true;
        }
      }

      const saleTotalMoney = Money.fromString(sale.total);
      let paymentStatus: SalePaymentStatus = 'pending';
      if (sale.status === 'voided') {
        paymentStatus = 'voided';
      } else if (totalPaid.gte(saleTotalMoney)) {
        paymentStatus = 'paid';
      } else if (hasOverdue) {
        paymentStatus = 'overdue';
      } else if (totalPaid.isPositive()) {
        paymentStatus = 'partial';
      }

      result.set(sale.id, {
        paidAmount: totalPaid.toFixed(),
        paymentStatus,
        obligations: mappedObs,
      });
    }

    return result;
  }

  private async nextInternalNumber(tx: OrganizationTx, organizationId: string): Promise<number> {
    const [row] = await tx
      .select({
        maxInternal: sql<string | number>`COALESCE(MAX(${sales.internalNumber}), 0)`,
      })
      .from(sales)
      .where(eq(sales.organizationId, organizationId));

    const currentMax = Number(row?.maxInternal ?? 0);
    return currentMax + 1;
  }

  private async resolveIgvRateForDate(
    tx: OrganizationTx,
    issueDate: string,
    allowDefaultFallback = false,
  ): Promise<string> {
    const [rateRow] = await tx
      .select({ rate: taxRates.rate })
      .from(taxRates)
      .where(
        and(
          eq(taxRates.kind, 'igv'),
          lte(taxRates.validFrom, issueDate),
          or(isNull(taxRates.validTo), gte(taxRates.validTo, issueDate)),
        ),
      )
      .orderBy(desc(taxRates.validFrom))
      .limit(1);

    if (!rateRow) {
      if (allowDefaultFallback) {
        return DEFAULT_IGV_RATE;
      }
      throw new BadRequestException(
        `No encontramos una tasa de IGV vigente para la fecha ${formatDisplayDate(issueDate)}. Regístrala en Configuración → Impuestos y límites.`,
      );
    }

    return rateRow.rate;
  }

  private async evaluateNumber(
    tx: OrganizationTx,
    organizationId: string,
    voucherType: VoucherType,
    normalizedSeries: string,
    correlativo: number,
    lockedSeriesRow?: VoucherSeriesRow,
  ): Promise<CheckSaleNumberResponse> {
    const voucherNumber = formatVoucherId(normalizedSeries, correlativo);

    let seriesRow = lockedSeriesRow;
    if (!seriesRow) {
      const [foundSeries] = await tx
        .select()
        .from(voucherSeries)
        .where(
          and(
            eq(voucherSeries.organizationId, organizationId),
            eq(voucherSeries.voucherType, voucherType),
            eq(voucherSeries.series, normalizedSeries),
          ),
        )
        .limit(1);
      seriesRow = foundSeries;
    }

    const seriesInfo = seriesRow
      ? {
          id: seriesRow.id,
          numberingMode: seriesRow.numberingMode,
          startingCorrelativo: seriesRow.startingCorrelativo,
          lastUsedCorrelativo: seriesRow.lastUsedCorrelativo,
          validFrom: seriesRow.validFrom,
          validTo: seriesRow.validTo ?? null,
          isActive: seriesRow.validTo === null,
        }
      : null;

    const [duplicate] = await tx
      .select()
      .from(sales)
      .where(
        and(
          eq(sales.organizationId, organizationId),
          eq(sales.voucherType, voucherType),
          eq(sales.series, normalizedSeries),
          eq(sales.correlativo, correlativo),
        ),
      )
      .limit(1);

    if (duplicate) {
      const article = VOUCHER_DUPLICATE_ARTICLE[voucherType];
      return {
        voucherNumber,
        isDuplicate: true,
        duplicateSale: {
          id: duplicate.id,
          voucherNumber,
          issueDate: duplicate.issueDate,
          status: duplicate.status,
          total: duplicate.total,
          currency: duplicate.currency === 'USD' ? 'USD' : 'PEN',
        },
        blockingError: `Ya existe ${article} ${voucherNumber} del ${formatDisplayDate(duplicate.issueDate)}. Revisa el número.`,
        warnings: [],
        seriesInfo,
      };
    }

    const warnings: SaleNumberWarning[] = [];

    if (seriesRow?.validTo !== null && seriesRow?.validTo !== undefined) {
      const monthYear = `${seriesRow.validTo.slice(5, 7)}/${seriesRow.validTo.slice(0, 4)}`;
      warnings.push({
        code: 'closed_series',
        message: `Esta serie se usó hasta ${monthYear} (${formatDisplayDate(seriesRow.validTo)}). ¿Es un comprobante atrasado?`,
      });
    }

    if (seriesRow) {
      const belowStart = correlativo < seriesRow.startingCorrelativo;
      const aboveClosedEnd =
        seriesRow.validTo !== null &&
        seriesRow.lastUsedCorrelativo >= seriesRow.startingCorrelativo &&
        correlativo > seriesRow.lastUsedCorrelativo;

      if (belowStart || aboveClosedEnd) {
        const rangeText =
          seriesRow.validTo !== null &&
          seriesRow.lastUsedCorrelativo >= seriesRow.startingCorrelativo
            ? `Esta serie está declarada del ${seriesRow.startingCorrelativo} al ${seriesRow.lastUsedCorrelativo}.`
            : `Esta serie inicia en el número ${seriesRow.startingCorrelativo}.`;
        warnings.push({
          code: 'out_of_range',
          message: rangeText,
        });
      }
    }

    const [neighborBounds] = await tx
      .select({
        maxBelow: sql<
          number | null
        >`MAX(${sales.correlativo}) FILTER (WHERE ${sales.correlativo} < ${correlativo})`,
        minAbove: sql<
          number | null
        >`MIN(${sales.correlativo}) FILTER (WHERE ${sales.correlativo} > ${correlativo})`,
      })
      .from(sales)
      .where(
        and(
          eq(sales.organizationId, organizationId),
          eq(sales.voucherType, voucherType),
          eq(sales.series, normalizedSeries),
        ),
      );

    const missingCorrelativos: number[] = [];
    const maxBelow =
      neighborBounds?.maxBelow !== null && neighborBounds?.maxBelow !== undefined
        ? Number(neighborBounds.maxBelow)
        : null;
    const minAbove =
      neighborBounds?.minAbove !== null && neighborBounds?.minAbove !== undefined
        ? Number(neighborBounds.minAbove)
        : null;

    if (maxBelow !== null && correlativo - maxBelow > 1) {
      const upperBound = Math.min(correlativo - 1, maxBelow + 20);
      for (let num = maxBelow + 1; num <= upperBound; num += 1) {
        missingCorrelativos.push(num);
      }
    }

    if (minAbove !== null && minAbove - correlativo > 1) {
      const upperBound = Math.min(minAbove - 1, correlativo + 20);
      for (let num = correlativo + 1; num <= upperBound; num += 1) {
        missingCorrelativos.push(num);
      }
    }

    if (missingCorrelativos.length > 0) {
      const missingVoucherIds = missingCorrelativos.map((num) =>
        formatVoucherId(normalizedSeries, num),
      );
      const message =
        missingVoucherIds.length === 1
          ? `${missingVoucherIds[0]} no está registrado.`
          : `Faltan ${missingVoucherIds.length} comprobantes sin registrar (${missingVoucherIds[0]} … ${missingVoucherIds[missingVoucherIds.length - 1]}).`;
      warnings.push({
        code: 'gap',
        message,
        missingCorrelativos,
        missingVoucherIds,
      });
    }

    return {
      voucherNumber,
      isDuplicate: false,
      duplicateSale: null,
      blockingError: null,
      warnings,
      seriesInfo,
    };
  }
}

function mapSaleObligationRow(row: PaymentObligationRow, settledAmount: string): PaymentObligation {
  const expected = Money.fromString(row.expectedAmount);
  const settled = Money.fromString(settledAmount);
  const remaining = expected.sub(settled);

  return {
    id: row.id,
    organizationId: row.organizationId,
    kind: row.kind,
    saleId: row.saleId ?? null,
    purchaseId: row.purchaseId ?? null,
    dueDate: row.dueDate,
    expectedAmount: expected.toFixed(),
    settledAmount: settled.toFixed(),
    remainingAmount: remaining.lt(Money.zero()) ? '0.00' : remaining.toFixed(),
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
  };
}

export function mapSaleRow(
  row: SaleRow,
  counterpartyRow: CounterpartyRow | null,
  createdByName: string | null | undefined,
  summary?: {
    paidAmount: string;
    paymentStatus: SalePaymentStatus;
  },
): Sale {
  const trimmedSeries = row.series ? row.series.trim() : null;
  const voucherNumber =
    trimmedSeries && row.correlativo !== null
      ? formatVoucherId(trimmedSeries, row.correlativo)
      : null;
  const currency = row.currency.trim() === 'USD' ? 'USD' : 'PEN';
  const totalPen =
    currency === 'USD' && row.exchangeRate
      ? convertToPen(row.total, row.exchangeRate).toFixed()
      : row.total;

  const totalMoney = Money.fromString(row.total);
  const paidMoney = Money.fromString(summary?.paidAmount ?? '0.00');
  const remainingMoney = totalMoney.sub(paidMoney);
  const clampedRemaining = remainingMoney.lt(Money.zero()) ? Money.zero() : remainingMoney;

  const fallbackPaymentStatus: SalePaymentStatus =
    row.status === 'voided'
      ? 'voided'
      : paidMoney.gte(totalMoney)
        ? 'paid'
        : paidMoney.isPositive()
          ? 'partial'
          : 'pending';

  return {
    id: row.id,
    organizationId: row.organizationId,
    voucherType: row.voucherType,
    series: trimmedSeries,
    correlativo: row.correlativo ?? null,
    voucherNumber,
    issueDate: row.issueDate,
    counterpartyId: row.counterpartyId ?? null,
    counterparty: counterpartyRow
      ? {
          id: counterpartyRow.id,
          documentType: counterpartyRow.documentType,
          documentNumber: counterpartyRow.documentNumber,
          legalName: counterpartyRow.legalName,
          tradeName: counterpartyRow.tradeName ?? null,
        }
      : null,
    currency,
    exchangeRate: row.exchangeRate ?? null,
    subtotal: row.subtotal,
    discountAmount: row.discountAmount,
    igvRate: row.igvRate,
    igvAmount: row.igvAmount,
    otherTaxesAmount: row.otherTaxesAmount,
    total: row.total,
    totalPen,
    paymentCondition: row.paymentCondition,
    creditDueDate: row.creditDueDate ?? null,
    installmentCount: row.installmentCount,
    paymentStatus: summary?.paymentStatus ?? fallbackPaymentStatus,
    paidAmount: paidMoney.toFixed(),
    remainingAmount: row.status === 'voided' ? '0.00' : clampedRemaining.toFixed(),
    status: row.status,
    notes: row.notes ?? null,
    origin: row.origin,
    sunatStatus: row.sunatStatus,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    createdByName: createdByName?.trim() || 'Usuario',
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
    updatedBy: row.updatedBy ?? null,
  };
}
