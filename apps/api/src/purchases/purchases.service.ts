import type {
  CheckPurchaseNumberQuery,
  CheckPurchaseNumberResponse,
  CreatePurchaseBody,
  CreatePurchaseResponse,
  ListPurchasesQuery,
  ListPurchasesResponse,
  PaymentObligation,
  PayPurchaseBody,
  PayPurchaseResponse,
  Purchase,
  PurchaseDetail,
  PurchaseFormContextResponse,
  PurchaseNumberWarning,
  PurchasePaymentStatus,
  SupplierPurchaseSeriesQuery,
  SupplierPurchaseSeriesResponse,
  VoidPurchaseBody,
  VoidPurchaseResponse,
} from '@gestion-comercial/contract';
import {
  accounts,
  type CounterpartyRow,
  counterparties,
  ledgerEntries,
  type OrganizationTx,
  type PurchaseRow,
  paymentAllocations,
  paymentMethodConfigs,
  paymentObligations,
  payments,
  purchases,
  user,
  withOrganization,
} from '@gestion-comercial/db';
import {
  assertInstallmentsSumEqualsTotal,
  buildInstallmentScheduleByDueDate,
  businessDate,
  convertToPen,
  deriveSaleAmounts,
  formatVoucherId,
  getEffectivePaymentMethodLabel,
  Money,
  normalizeSeriesCode,
  parseExchangeRate,
  type VoucherType,
} from '@gestion-comercial/domain';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  lt,
  lte,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { ADVISORY_LOCK_DOMAIN, acquireDomainLock } from '../common/advisory-locks.js';
import { decodeTypedCursor, encodeTypedCursor, isAfterCursor } from '../common/cursor.js';
import {
  assertInstallmentDatesWithinRange,
  resolveIgvRateForDate,
  sumSettledAllocationsByObligationIds,
} from '../common/financial-helpers.js';
import { normalizeOptionalIdempotencyKey, requireIdempotencyKey } from '../common/idempotency.js';
import { isPgUniqueViolation } from '../common/pg-errors.js';
import { PaymentMethodsConfigService } from '../config/payment-methods.service.js';
import { DatabaseService } from '../db/database.service.js';
import { PaymentReceiptsService } from '../payment-receipts/payment-receipts.service.js';
import { mapObligationRow, mapPaymentRow } from '../payments/payments.service.js';
import {
  assertPayPurchaseReplayMatches,
  findPurchasePayReplayByIdempotencyKey,
  recordPurchasePaymentInTx,
} from './purchases-payment.handler.js';

const PURCHASE_VOUCHER_ARTICLE: Record<VoucherType, string> = {
  '01': 'la factura',
  '03': 'la boleta de venta',
  '07': 'la nota de crédito',
  '08': 'la nota de débito',
  '12': 'el ticket',
};

@Injectable()
export class PurchasesService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(PaymentMethodsConfigService)
    private readonly paymentMethodsConfig: PaymentMethodsConfigService,
    @Inject(PaymentReceiptsService)
    private readonly paymentReceiptsService: PaymentReceiptsService,
  ) {}

  async getFormContext(tenant: TenantContext): Promise<PurchaseFormContextResponse> {
    const today = businessDate();

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const activeIgvRate = await resolveIgvRateForDate(tx, tenant.organizationId, today, true);
      return {
        today,
        activeIgvRate,
        canCreate: tenant.ability.can('create', 'Purchase'),
        canVoid: tenant.ability.can('void', 'Purchase'),
      };
    });
  }

  async listSupplierSeries(
    tenant: TenantContext,
    supplierId: string,
    query: SupplierPurchaseSeriesQuery,
  ): Promise<SupplierPurchaseSeriesResponse> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const [supplier] = await tx
        .select({ id: counterparties.id })
        .from(counterparties)
        .where(
          and(
            eq(counterparties.id, supplierId),
            eq(counterparties.organizationId, tenant.organizationId),
          ),
        )
        .limit(1);

      if (!supplier) {
        throw new NotFoundException('No encontramos el proveedor indicado.');
      }

      const conditions = [
        eq(purchases.organizationId, tenant.organizationId),
        eq(purchases.supplierId, supplierId),
      ];
      if (query.voucherType) {
        conditions.push(eq(purchases.voucherType, query.voucherType));
      }

      const rows = await tx
        .select({
          series: purchases.series,
          voucherType: purchases.voucherType,
          lastCorrelativo: sql<number>`MAX(${purchases.correlativo})::int`,
          usageCount: sql<number>`COUNT(*)::int`,
          lastIssueDate: sql<string>`MAX(${purchases.issueDate})::text`,
          lastCreatedAt: sql<Date>`MAX(${purchases.createdAt})`,
        })
        .from(purchases)
        .where(and(...conditions))
        .groupBy(purchases.voucherType, purchases.series)
        .orderBy(desc(sql`MAX(${purchases.createdAt})`), asc(purchases.series));

      return {
        supplierId,
        items: rows.map((row) => ({
          series: row.series.trim(),
          voucherType: row.voucherType,
          lastCorrelativo: Number(row.lastCorrelativo),
          usageCount: Number(row.usageCount),
          lastIssueDate: row.lastIssueDate,
        })),
      };
    });
  }

  async checkNumber(
    tenant: TenantContext,
    query: CheckPurchaseNumberQuery,
  ): Promise<CheckPurchaseNumberResponse> {
    const normalizedSeries = normalizeSeriesCode(query.series);

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const [supplier] = await tx
        .select({ id: counterparties.id })
        .from(counterparties)
        .where(
          and(
            eq(counterparties.id, query.supplierId),
            eq(counterparties.organizationId, tenant.organizationId),
          ),
        )
        .limit(1);

      if (!supplier) {
        throw new NotFoundException('No encontramos el proveedor indicado.');
      }

      return this.evaluateSupplierNumber(
        tx,
        tenant.organizationId,
        query.supplierId,
        query.voucherType,
        normalizedSeries,
        query.correlativo,
      );
    });
  }

  async list(tenant: TenantContext, query: ListPurchasesQuery): Promise<ListPurchasesResponse> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const today = businessDate();
      const baseConditions = [eq(purchases.organizationId, tenant.organizationId)];

      if (query.from) {
        baseConditions.push(gte(purchases.issueDate, query.from));
      }
      if (query.to) {
        baseConditions.push(lte(purchases.issueDate, query.to));
      }
      if (query.supplierId) {
        baseConditions.push(eq(purchases.supplierId, query.supplierId));
      }
      if (query.status) {
        baseConditions.push(eq(purchases.status, query.status));
      }
      if (query.paymentCondition) {
        baseConditions.push(eq(purchases.paymentCondition, query.paymentCondition));
      }

      const rawQ = query.q?.trim();
      if (rawQ) {
        const escaped = rawQ.replace(/[%_\\]/g, (ch) => `\\${ch}`);
        const pattern = `%${escaped}%`;
        const numericOnly = rawQ.replace(/^0+/, '');
        const numericCorrelativo = /^\d+$/.test(numericOnly)
          ? Number.parseInt(numericOnly, 10)
          : NaN;
        const formattedVoucherExpr = sql`(${purchases.series} || '-' || lpad(${purchases.correlativo}::text, 8, '0'))`;
        const shortVoucherExpr = sql`(${purchases.series} || '-' || ${purchases.correlativo}::text)`;

        const searchParts = [
          ilike(counterparties.legalName, pattern),
          ilike(counterparties.tradeName, pattern),
          ilike(counterparties.documentNumber, pattern),
          ilike(purchases.notes, pattern),
          ilike(purchases.series, pattern),
          sql`${formattedVoucherExpr} ILIKE ${pattern}`,
          sql`${shortVoucherExpr} ILIKE ${pattern}`,
        ];
        if (Number.isInteger(numericCorrelativo) && numericCorrelativo > 0) {
          searchParts.push(eq(purchases.correlativo, numericCorrelativo));
        }

        const searchClause = or(...searchParts);
        if (searchClause) {
          baseConditions.push(searchClause);
        }
      }

      const isPageMode = query.page !== undefined;
      const activeSortBy = query.sortBy ?? 'issueDate';
      const activeSortDir = query.sortDir === 'asc' ? 'asc' : 'desc';
      const conditions = [...baseConditions];
      const decodedCursor =
        !isPageMode && query.cursor
          ? decodeTypedCursor(query.cursor, activeSortBy, activeSortDir, {
              sortBy: 'issueDate',
              sortDir: 'desc',
            })
          : null;

      const lowerSupplierExpr = sql<string>`lower(${counterparties.legalName})`;
      const cmp = activeSortDir === 'asc' ? gt : lt;

      if (decodedCursor && !query.paymentStatus) {
        let cursorClause: SQL | undefined;
        switch (activeSortBy) {
          case 'voucherNumber': {
            const colonIdx = decodedCursor.value.lastIndexOf(':');
            const cursorSeries = colonIdx > 0 ? decodedCursor.value.slice(0, colonIdx) : '';
            const cursorCorrelativo =
              colonIdx > 0 ? Number.parseInt(decodedCursor.value.slice(colonIdx + 1), 10) : NaN;
            if (cursorSeries && Number.isInteger(cursorCorrelativo)) {
              cursorClause = or(
                cmp(purchases.series, cursorSeries),
                and(
                  eq(purchases.series, cursorSeries),
                  cmp(purchases.correlativo, cursorCorrelativo),
                ),
                and(
                  eq(purchases.series, cursorSeries),
                  eq(purchases.correlativo, cursorCorrelativo),
                  cmp(purchases.id, decodedCursor.id),
                ),
              );
            }
            break;
          }
          case 'supplier':
            cursorClause = or(
              cmp(lowerSupplierExpr, decodedCursor.value),
              and(eq(lowerSupplierExpr, decodedCursor.value), cmp(purchases.id, decodedCursor.id)),
            );
            break;
          case 'total':
            cursorClause = or(
              cmp(purchases.total, decodedCursor.value),
              and(eq(purchases.total, decodedCursor.value), cmp(purchases.id, decodedCursor.id)),
            );
            break;
          case 'status':
            cursorClause = or(
              cmp(purchases.status, decodedCursor.value as 'draft' | 'confirmed' | 'voided'),
              and(
                eq(purchases.status, decodedCursor.value as 'draft' | 'confirmed' | 'voided'),
                cmp(purchases.id, decodedCursor.id),
              ),
            );
            break;
          default:
            if (/^\d{4}-\d{2}-\d{2}$/.test(decodedCursor.value)) {
              cursorClause = or(
                cmp(purchases.issueDate, decodedCursor.value),
                and(
                  eq(purchases.issueDate, decodedCursor.value),
                  cmp(purchases.id, decodedCursor.id),
                ),
              );
            }
            break;
        }
        if (cursorClause) {
          conditions.push(cursorClause);
        }
      }

      const dirFn = activeSortDir === 'asc' ? asc : desc;
      const orderByClauses = (() => {
        switch (activeSortBy) {
          case 'voucherNumber':
            return [dirFn(purchases.series), dirFn(purchases.correlativo), dirFn(purchases.id)];
          case 'supplier':
            return [dirFn(lowerSupplierExpr), dirFn(purchases.id)];
          case 'total':
            return [dirFn(purchases.total), dirFn(purchases.id)];
          case 'status':
            return [dirFn(purchases.status), dirFn(purchases.id)];
          default:
            return [dirFn(purchases.issueDate), dirFn(purchases.id)];
        }
      })();

      const getPurchaseCursorValue = (item: Purchase): string => {
        switch (activeSortBy) {
          case 'voucherNumber':
            return `${item.series}:${item.correlativo}`;
          case 'supplier':
            return item.supplier.legalName.toLowerCase();
          case 'total':
            return item.total;
          case 'status':
            return item.status;
          default:
            return item.issueDate;
        }
      };

      const offset = query.page !== undefined ? (query.page - 1) * query.limit : 0;

      if (query.paymentStatus) {
        const allRows = await tx
          .select({
            purchase: purchases,
            supplier: counterparties,
            createdByName: user.name,
          })
          .from(purchases)
          .innerJoin(counterparties, eq(purchases.supplierId, counterparties.id))
          .leftJoin(user, eq(purchases.createdBy, user.id))
          .where(and(...baseConditions))
          .orderBy(...orderByClauses);

        const summaryByPurchaseId = await this.loadPaymentSummariesForPurchases(
          tx,
          tenant.organizationId,
          allRows.map((r) => r.purchase.id),
          today,
        );

        let filtered = allRows
          .map((r) => {
            const summary = summaryByPurchaseId.get(r.purchase.id);
            return mapPurchaseRow(
              r.purchase,
              r.supplier,
              r.createdByName,
              summary?.paidAmount ?? '0.00',
              summary?.hasOverdue ?? false,
            );
          })
          .filter((item) => item.paymentStatus === query.paymentStatus);

        const totalCount = filtered.length;
        if (decodedCursor) {
          filtered = filtered.filter((item) => {
            const val = getPurchaseCursorValue(item);
            const primaryCmp =
              activeSortBy === 'total'
                ? Money.fromString(val).lt(Money.fromString(decodedCursor.value))
                  ? -1
                  : Money.fromString(val).gt(Money.fromString(decodedCursor.value))
                    ? 1
                    : 0
                : val.localeCompare(decodedCursor.value);
            return isAfterCursor(primaryCmp, item.id, decodedCursor.id, activeSortDir);
          });
        }

        const pageRows = isPageMode
          ? filtered.slice(offset, offset + query.limit)
          : filtered.slice(0, query.limit);
        const hasMore = isPageMode
          ? offset + pageRows.length < totalCount
          : filtered.length > query.limit;
        const last = pageRows[pageRows.length - 1];
        const nextCursor =
          hasMore && last
            ? encodeTypedCursor(activeSortBy, activeSortDir, getPurchaseCursorValue(last), last.id)
            : null;

        return {
          items: pageRows,
          nextCursor,
          totalCount,
        };
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(purchases)
        .innerJoin(counterparties, eq(purchases.supplierId, counterparties.id))
        .where(and(...baseConditions));
      const totalCount = countRow?.count ?? 0;

      const baseQuery = tx
        .select({
          purchase: purchases,
          supplier: counterparties,
          createdByName: user.name,
        })
        .from(purchases)
        .innerJoin(counterparties, eq(purchases.supplierId, counterparties.id))
        .leftJoin(user, eq(purchases.createdBy, user.id))
        .where(and(...conditions))
        .orderBy(...orderByClauses)
        .limit(query.limit + 1);

      const rows = isPageMode ? await baseQuery.offset(offset) : await baseQuery;

      const summaryByPurchaseId = await this.loadPaymentSummariesForPurchases(
        tx,
        tenant.organizationId,
        rows.map((r) => r.purchase.id),
        today,
      );

      const mapped = rows.map((r) => {
        const summary = summaryByPurchaseId.get(r.purchase.id);
        return mapPurchaseRow(
          r.purchase,
          r.supplier,
          r.createdByName,
          summary?.paidAmount ?? '0.00',
          summary?.hasOverdue ?? false,
        );
      });

      const hasMore = mapped.length > query.limit;
      const items = hasMore ? mapped.slice(0, query.limit) : mapped;
      const last = items[items.length - 1];
      const nextCursor =
        hasMore && last
          ? encodeTypedCursor(activeSortBy, activeSortDir, getPurchaseCursorValue(last), last.id)
          : null;

      return {
        items,
        nextCursor,
        totalCount,
      };
    });
  }

  async getById(tenant: TenantContext, id: string): Promise<PurchaseDetail> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      return this.getDetailInTx(tx, tenant.organizationId, id);
    });
  }

  async create(
    tenant: TenantContext,
    body: CreatePurchaseBody,
    rawIdempotencyKey?: string,
  ): Promise<CreatePurchaseResponse> {
    const idempotencyKey = normalizeOptionalIdempotencyKey(rawIdempotencyKey);

    const today = businessDate();
    const normalizedSeries = normalizeSeriesCode(body.series);

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        await acquireDomainLock(tx, tenant.organizationId, ADVISORY_LOCK_DOMAIN.PURCHASES);

        if (idempotencyKey) {
          const replay = await this.findPurchaseReplayByIdempotencyKey(
            tx,
            tenant,
            idempotencyKey,
            body,
            normalizedSeries,
            today,
          );
          if (replay) {
            return replay;
          }
        }

        const [supplier] = await tx
          .select()
          .from(counterparties)
          .where(
            and(
              eq(counterparties.id, body.supplierId),
              eq(counterparties.organizationId, tenant.organizationId),
            ),
          )
          .limit(1);

        if (!supplier?.isSupplier) {
          throw new BadRequestException({
            error: 'Proveedor inválido',
            message: 'Selecciona un proveedor válido registrado en tu empresa.',
            errors: [{ path: 'supplierId', message: 'Selecciona un proveedor válido.' }],
          });
        }

        if (!supplier.isActive) {
          throw new BadRequestException({
            error: 'Proveedor inactivo',
            message: 'El proveedor elegido está desactivado. Actívalo o elige otro proveedor.',
            errors: [{ path: 'supplierId', message: 'El proveedor está desactivado.' }],
          });
        }

        const issueDate = body.issueDate ?? today;
        if (issueDate > today) {
          throw new BadRequestException({
            error: 'Fecha inválida',
            message: `La fecha de emisión (${issueDate}) no puede ser posterior a hoy (${today}).`,
            errors: [{ path: 'issueDate', message: 'La fecha no puede ser futura.' }],
          });
        }

        const igvRate = await resolveIgvRateForDate(tx, tenant.organizationId, issueDate);
        const derived = deriveSaleAmounts({
          amount: body.amount,
          includesIgv: body.includesIgv,
          igvRate,
        });

        let normalizedExchangeRate: string | null = null;
        if (body.currency === 'USD') {
          if (!body.exchangeRate) {
            throw new BadRequestException('Ingresa el tipo de cambio para compras en dólares.');
          }
          normalizedExchangeRate = parseExchangeRate(body.exchangeRate);
        }

        const numberCheck = await this.evaluateSupplierNumber(
          tx,
          tenant.organizationId,
          supplier.id,
          body.voucherType,
          normalizedSeries,
          body.correlativo,
        );

        if (numberCheck.isDuplicate) {
          throw new ConflictException(
            numberCheck.blockingError ??
              `Ya tienes cargada ${PURCHASE_VOUCHER_ARTICLE[body.voucherType]} ${numberCheck.voucherNumber} de este proveedor.`,
          );
        }

        let effectiveCreditDueDate: string | null = null;
        let effectiveInstallmentCount = 1;
        let installmentSchedule: Array<{ dueDate: string; expectedAmount: string }>;

        if (body.paymentCondition === 'cash') {
          if (body.creditDueDate || (body.installmentCount ?? 1) > 1) {
            throw new BadRequestException(
              'Las compras al contado no tienen fecha límite de crédito ni cuotas.',
            );
          }
          if (body.installments && body.installments.length > 1) {
            throw new BadRequestException('Las compras al contado no se dividen en cuotas.');
          }
          installmentSchedule = [{ dueDate: issueDate, expectedAmount: derived.total }];
        } else {
          const creditDueDate = body.creditDueDate ?? null;
          if (!creditDueDate) {
            throw new BadRequestException({
              error: 'Fecha límite requerida',
              message: 'Ingresa la fecha límite de pago para compras al crédito.',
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
                  : 'La suma de las cuotas debe coincidir con el total de la compra.',
              );
            }
            assertInstallmentDatesWithinRange(body.installments, issueDate, creditDueDate);
            installmentSchedule = body.installments.map((item) => ({
              dueDate: item.dueDate,
              expectedAmount: Money.fromString(item.amount).toFixed(),
            }));
          } else {
            const count = body.installmentCount ?? 1;
            try {
              installmentSchedule = buildInstallmentScheduleByDueDate({
                total: derived.total,
                count,
                issueDate,
                finalDueDate: creditDueDate,
              }).map((item) => ({
                dueDate: item.dueDate,
                expectedAmount: item.amount,
              }));
            } catch (err) {
              throw new BadRequestException(
                err instanceof Error ? err.message : 'No pudimos calcular el cronograma de cuotas.',
              );
            }
          }

          effectiveCreditDueDate = creditDueDate;
          effectiveInstallmentCount = installmentSchedule.length;
        }

        const nextInternalNumber = await this.nextInternalNumber(tx, tenant.organizationId);

        const [createdPurchase] = await tx
          .insert(purchases)
          .values({
            organizationId: tenant.organizationId,
            internalNumber: nextInternalNumber,
            supplierId: supplier.id,
            voucherType: body.voucherType,
            series: normalizedSeries,
            correlativo: body.correlativo,
            issueDate,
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
            isCreditFiscal: body.isCreditFiscal,
            status: 'confirmed',
            idempotencyKey,
            notes: body.notes ?? null,
            detraccionAmount: '0.00',
            detraccionRate: null,
            detraccionBankAccount: null,
            retencionAmount: '0.00',
            percepcionAmount: '0.00',
            origin: 'external',
            sunatStatus: body.sunatStatus ?? 'accepted',
            createdBy: tenant.userId,
          })
          .returning();

        if (!createdPurchase) {
          throw new Error('Failed to insert purchase row');
        }

        const insertedObligations = await tx
          .insert(paymentObligations)
          .values(
            installmentSchedule.map((item) => ({
              organizationId: tenant.organizationId,
              kind: 'payable' as const,
              saleId: null,
              purchaseId: createdPurchase.id,
              dueDate: item.dueDate,
              expectedAmount: item.expectedAmount,
              status: 'pending' as const,
              createdBy: tenant.userId,
            })),
          )
          .returning();

        const hasOverdue = insertedObligations.some((ob) => ob.dueDate < today);

        return {
          purchase: mapPurchaseRow(createdPurchase, supplier, tenant.userName, '0.00', hasOverdue),
          obligations: insertedObligations.map((ob) => mapObligationRow(ob, '0.00')),
          warnings: numberCheck.warnings,
        };
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        const voucherNumber = formatVoucherId(normalizedSeries, body.correlativo);
        const article = PURCHASE_VOUCHER_ARTICLE[body.voucherType];
        throw new ConflictException(
          `Ya tienes cargada ${article} ${voucherNumber} de este proveedor.`,
        );
      }
      throw error;
    }
  }

  private get paymentHandlerDeps() {
    return {
      paymentReceiptsService: this.paymentReceiptsService,
      loadPaymentSummariesForPurchases: this.loadPaymentSummariesForPurchases.bind(this),
      mapPurchaseRow,
    };
  }

  async payPurchase(
    tenant: TenantContext,
    purchaseId: string,
    rawIdempotencyKey: string | undefined,
    body: PayPurchaseBody,
  ): Promise<PayPurchaseResponse> {
    const idempotencyKey = requireIdempotencyKey(rawIdempotencyKey);
    const today = businessDate();

    if (body.method === '013') {
      throw new BadRequestException(
        'Elige un medio de pago real (efectivo, Yape, Plin, transferencia o tarjeta) para registrar el pago.',
      );
    }

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        await acquireDomainLock(
          tx,
          tenant.organizationId,
          ADVISORY_LOCK_DOMAIN.PAYMENTS_OBLIGATIONS,
        );

        await this.paymentMethodsConfig.ensureDefaults(tx, tenant.organizationId);

        const existingReplay = await findPurchasePayReplayByIdempotencyKey(
          tx,
          this.paymentHandlerDeps,
          tenant.organizationId,
          idempotencyKey,
        );
        if (existingReplay) {
          assertPayPurchaseReplayMatches(existingReplay, purchaseId, body);
          return existingReplay;
        }

        const [purchaseRow] = await tx
          .select()
          .from(purchases)
          .where(
            and(eq(purchases.id, purchaseId), eq(purchases.organizationId, tenant.organizationId)),
          )
          .for('update')
          .limit(1);

        if (!purchaseRow) {
          throw new NotFoundException('No encontramos la compra indicada.');
        }

        if (purchaseRow.status !== 'confirmed') {
          throw new ConflictException(
            'Solo puedes registrar pagos sobre compras registradas que no estén anuladas.',
          );
        }

        const [supplier] = await tx
          .select()
          .from(counterparties)
          .where(
            and(
              eq(counterparties.id, purchaseRow.supplierId),
              eq(counterparties.organizationId, tenant.organizationId),
            ),
          )
          .limit(1);

        if (!supplier) {
          throw new NotFoundException('No encontramos el proveedor de esta compra.');
        }

        let candidateObligations = await tx
          .select()
          .from(paymentObligations)
          .where(
            and(
              eq(paymentObligations.organizationId, tenant.organizationId),
              eq(paymentObligations.purchaseId, purchaseRow.id),
            ),
          )
          .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id))
          .for('update');

        if (candidateObligations.length === 0) {
          const dueDate = purchaseRow.creditDueDate ?? purchaseRow.issueDate;
          const [createdObligation] = await tx
            .insert(paymentObligations)
            .values({
              organizationId: tenant.organizationId,
              kind: 'payable',
              saleId: null,
              purchaseId: purchaseRow.id,
              dueDate,
              expectedAmount: purchaseRow.total,
              status: 'pending',
              createdBy: tenant.userId,
            })
            .returning();

          if (!createdObligation) {
            throw new Error('Failed to create payment obligation for purchase');
          }
          candidateObligations = [createdObligation];
        }

        return recordPurchasePaymentInTx(
          tx,
          this.paymentHandlerDeps,
          tenant,
          idempotencyKey,
          purchaseRow,
          supplier,
          candidateObligations,
          body,
          today,
        );
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        const replayed = await withOrganization(
          this.database.db,
          tenant.organizationId,
          async (tx) =>
            findPurchasePayReplayByIdempotencyKey(
              tx,
              this.paymentHandlerDeps,
              tenant.organizationId,
              idempotencyKey,
            ),
        );
        if (replayed) {
          assertPayPurchaseReplayMatches(replayed, purchaseId, body);
          return replayed;
        }
      }
      throw error;
    }
  }

  async voidPurchase(
    tenant: TenantContext,
    purchaseId: string,
    body: VoidPurchaseBody,
  ): Promise<VoidPurchaseResponse> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      await acquireDomainLock(tx, tenant.organizationId, ADVISORY_LOCK_DOMAIN.PAYMENTS_OBLIGATIONS);

      const [existing] = await tx
        .select()
        .from(purchases)
        .where(
          and(eq(purchases.id, purchaseId), eq(purchases.organizationId, tenant.organizationId)),
        )
        .for('update')
        .limit(1);

      if (!existing) {
        throw new NotFoundException('No encontramos la compra indicada.');
      }

      if (existing.status === 'voided') {
        throw new ConflictException('Esta compra ya fue anulada anteriormente.');
      }

      const [settledBatchPayment] = await tx
        .select({ id: payments.id })
        .from(paymentAllocations)
        .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
        .innerJoin(paymentObligations, eq(paymentAllocations.obligationId, paymentObligations.id))
        .where(
          and(
            eq(paymentAllocations.organizationId, tenant.organizationId),
            eq(paymentObligations.purchaseId, existing.id),
            eq(payments.status, 'settled'),
            sql`${payments.purchaseId} IS NULL`,
          ),
        )
        .limit(1);

      if (settledBatchPayment) {
        throw new ConflictException(
          'Esta compra tiene un pago múltiple aplicado junto a otros comprobantes. Revierte ese pago antes de anular la compra.',
        );
      }

      const settledPayments = await tx
        .select()
        .from(payments)
        .where(
          and(
            eq(payments.organizationId, tenant.organizationId),
            eq(payments.purchaseId, existing.id),
            eq(payments.status, 'settled'),
          ),
        )
        .for('update');

      const voucherNumber = formatVoucherId(existing.series.trim(), existing.correlativo);
      const trimmedReason = body.reason?.trim();

      for (const paymentRow of settledPayments) {
        await tx.update(payments).set({ status: 'reversed' }).where(eq(payments.id, paymentRow.id));

        if (paymentRow.receiptId) {
          await this.paymentReceiptsService.voidReceiptInTx(
            tx,
            tenant.organizationId,
            paymentRow.receiptId,
            trimmedReason ? `Anulación de compra: ${trimmedReason}` : 'Anulación de compra',
          );
        }

        const occurredAt = new Date();
        await tx.insert(ledgerEntries).values({
          organizationId: tenant.organizationId,
          accountId: paymentRow.accountId,
          direction: 'in',
          amount: paymentRow.amount,
          currency: paymentRow.currency.trim(),
          occurredAt,
          businessDate: sql`(${occurredAt.toISOString()}::timestamptz AT TIME ZONE 'America/Lima')::date`,
          sourceType: 'payment',
          sourcePaymentId: paymentRow.id,
          sourceCashSessionId: null,
          sourceAdjustmentId: null,
          idempotencyKey: `void-purchase:${existing.id}:reverse:${paymentRow.id}`,
          note: `Reversión por anulación de compra ${voucherNumber}`,
          createdBy: tenant.userId,
        });
      }

      if (settledPayments.length > 0) {
        await tx
          .update(paymentObligations)
          .set({ status: 'pending' })
          .where(
            and(
              eq(paymentObligations.organizationId, tenant.organizationId),
              eq(paymentObligations.purchaseId, existing.id),
            ),
          );
      }

      const nextNotes = trimmedReason
        ? existing.notes
          ? `${existing.notes}\nAnulación: ${trimmedReason}`
          : `Anulación: ${trimmedReason}`
        : existing.notes;

      const nextSunatStatus =
        existing.sunatStatus === 'not_applicable' ? 'not_applicable' : 'voided';

      await tx
        .update(purchases)
        .set({
          status: 'voided',
          sunatStatus: nextSunatStatus,
          notes: nextNotes,
          updatedAt: new Date(),
          updatedBy: tenant.userId,
        })
        .where(eq(purchases.id, existing.id));

      const detail = await this.getDetailInTx(tx, tenant.organizationId, existing.id);

      return {
        purchase: detail,
        reversedPaymentCount: settledPayments.length,
      };
    });
  }

  private async getDetailInTx(
    tx: OrganizationTx,
    organizationId: string,
    purchaseId: string,
  ): Promise<PurchaseDetail> {
    const today = businessDate();
    const [row] = await tx
      .select({
        purchase: purchases,
        supplier: counterparties,
        createdByName: user.name,
      })
      .from(purchases)
      .innerJoin(counterparties, eq(purchases.supplierId, counterparties.id))
      .leftJoin(user, eq(purchases.createdBy, user.id))
      .where(and(eq(purchases.id, purchaseId), eq(purchases.organizationId, organizationId)))
      .limit(1);

    if (!row) {
      throw new NotFoundException('No encontramos la compra indicada.');
    }

    const obligationRows = await tx
      .select()
      .from(paymentObligations)
      .where(
        and(
          eq(paymentObligations.organizationId, organizationId),
          eq(paymentObligations.purchaseId, purchaseId),
        ),
      )
      .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id));

    const settledByObligation = await sumSettledAllocationsByObligationIds(
      tx,
      obligationRows.map((obRow) => obRow.id),
    );
    const mappedObligations: PaymentObligation[] = [];
    let totalPaid = Money.zero();
    let hasOverdue = false;

    for (const obRow of obligationRows) {
      const settledMoney = settledByObligation.get(obRow.id) ?? Money.zero();
      totalPaid = totalPaid.add(settledMoney);
      if (obRow.status !== 'settled' && obRow.dueDate < today) {
        hasOverdue = true;
      }
      mappedObligations.push(mapObligationRow(obRow, settledMoney.toFixed()));
    }

    const paymentRows = await tx
      .select({
        payment: payments,
        accountName: accounts.name,
        labelOverride: paymentMethodConfigs.labelOverride,
        createdByName: user.name,
      })
      .from(payments)
      .innerJoin(accounts, eq(payments.accountId, accounts.id))
      .leftJoin(
        paymentMethodConfigs,
        and(
          eq(paymentMethodConfigs.organizationId, payments.organizationId),
          eq(paymentMethodConfigs.method, payments.method),
        ),
      )
      .leftJoin(user, eq(payments.createdBy, user.id))
      .where(
        and(
          eq(payments.organizationId, organizationId),
          or(
            eq(payments.purchaseId, purchaseId),
            sql`EXISTS (
              SELECT 1
              FROM ${paymentAllocations} pa
              INNER JOIN ${paymentObligations} po ON po.id = pa.obligation_id
              WHERE pa.payment_id = ${payments.id}
                AND po.organization_id = ${organizationId}
                AND po.purchase_id = ${purchaseId}
            )`,
          ),
        ),
      )
      .orderBy(desc(payments.createdAt), desc(payments.id));

    const receiptIds = paymentRows
      .map((p) => p.payment.receiptId)
      .filter((id): id is string => id !== null);
    const receiptNumberMap = await this.paymentReceiptsService.loadReceiptNumbersMap(
      tx,
      organizationId,
      receiptIds,
    );

    return {
      ...mapPurchaseRow(
        row.purchase,
        row.supplier,
        row.createdByName,
        totalPaid.toFixed(),
        hasOverdue,
      ),
      obligation: mappedObligations[0] ?? null,
      obligations: mappedObligations,
      payments: paymentRows.map((p) =>
        mapPaymentRow(
          p.payment,
          p.accountName,
          getEffectivePaymentMethodLabel(p.payment.method, p.labelOverride),
          p.createdByName,
          p.payment.receiptId ? (receiptNumberMap.get(p.payment.receiptId) ?? null) : null,
        ),
      ),
    };
  }

  private async evaluateSupplierNumber(
    tx: OrganizationTx,
    organizationId: string,
    supplierId: string,
    voucherType: VoucherType,
    normalizedSeries: string,
    correlativo: number,
  ): Promise<CheckPurchaseNumberResponse> {
    const voucherNumber = formatVoucherId(normalizedSeries, correlativo);

    const [duplicate] = await tx
      .select()
      .from(purchases)
      .where(
        and(
          eq(purchases.organizationId, organizationId),
          eq(purchases.supplierId, supplierId),
          eq(purchases.voucherType, voucherType),
          eq(purchases.series, normalizedSeries),
          eq(purchases.correlativo, correlativo),
        ),
      )
      .limit(1);

    if (duplicate) {
      const article = PURCHASE_VOUCHER_ARTICLE[voucherType];
      return {
        voucherNumber,
        isDuplicate: true,
        duplicatePurchase: {
          id: duplicate.id,
          voucherNumber,
          issueDate: duplicate.issueDate,
          status: duplicate.status,
          total: duplicate.total,
          currency: duplicate.currency.trim() === 'USD' ? 'USD' : 'PEN',
        },
        blockingError: `Ya tienes cargada ${article} ${voucherNumber} de este proveedor.`,
        warnings: [],
      };
    }

    const [neighborBounds] = await tx
      .select({
        maxBelow: sql<
          number | null
        >`MAX(${purchases.correlativo}) FILTER (WHERE ${purchases.correlativo} < ${correlativo})`,
        minAbove: sql<
          number | null
        >`MIN(${purchases.correlativo}) FILTER (WHERE ${purchases.correlativo} > ${correlativo})`,
      })
      .from(purchases)
      .where(
        and(
          eq(purchases.organizationId, organizationId),
          eq(purchases.supplierId, supplierId),
          eq(purchases.voucherType, voucherType),
          eq(purchases.series, normalizedSeries),
        ),
      );

    const warnings: PurchaseNumberWarning[] = [];
    const maxBelow =
      neighborBounds?.maxBelow !== null && neighborBounds?.maxBelow !== undefined
        ? Number(neighborBounds.maxBelow)
        : null;
    const minAbove =
      neighborBounds?.minAbove !== null && neighborBounds?.minAbove !== undefined
        ? Number(neighborBounds.minAbove)
        : null;

    if (maxBelow !== null && correlativo - maxBelow > 1) {
      const missingCorrelativos: number[] = [];
      const upperBound = Math.min(correlativo - 1, maxBelow + 20);
      for (let num = maxBelow + 1; num <= upperBound; num += 1) {
        missingCorrelativos.push(num);
      }
      const missingVoucherIds = missingCorrelativos.map((num) =>
        formatVoucherId(normalizedSeries, num),
      );
      const message =
        correlativo - maxBelow === 2
          ? `De este proveedor tienes ${normalizedSeries}-${maxBelow} y ${normalizedSeries}-${correlativo}. ¿Falta la ${maxBelow + 1}?`
          : `De este proveedor tienes ${normalizedSeries}-${maxBelow} y ${normalizedSeries}-${correlativo}. ¿Faltan los números del ${maxBelow + 1} al ${correlativo - 1}?`;
      warnings.push({
        code: 'gap',
        message,
        missingCorrelativos,
        missingVoucherIds,
      });
    }

    if (minAbove !== null && minAbove - correlativo > 1) {
      const missingCorrelativos: number[] = [];
      const upperBound = Math.min(minAbove - 1, correlativo + 20);
      for (let num = correlativo + 1; num <= upperBound; num += 1) {
        missingCorrelativos.push(num);
      }
      const missingVoucherIds = missingCorrelativos.map((num) =>
        formatVoucherId(normalizedSeries, num),
      );
      const message =
        minAbove - correlativo === 2
          ? `De este proveedor tienes ${normalizedSeries}-${correlativo} y ${normalizedSeries}-${minAbove}. ¿Falta la ${correlativo + 1}?`
          : `De este proveedor tienes ${normalizedSeries}-${correlativo} y ${normalizedSeries}-${minAbove}. ¿Faltan los números del ${correlativo + 1} al ${minAbove - 1}?`;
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
      duplicatePurchase: null,
      blockingError: null,
      warnings,
    };
  }

  private async findPurchaseReplayByIdempotencyKey(
    tx: OrganizationTx,
    tenant: TenantContext,
    idempotencyKey: string,
    body: CreatePurchaseBody,
    normalizedSeries: string,
    today: string,
  ): Promise<CreatePurchaseResponse | null> {
    const [existing] = await tx
      .select()
      .from(purchases)
      .where(
        and(
          eq(purchases.organizationId, tenant.organizationId),
          eq(purchases.idempotencyKey, idempotencyKey),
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

    if (
      existing.supplierId !== body.supplierId ||
      existing.voucherType !== body.voucherType ||
      existing.series.trim() !== normalizedSeries ||
      existing.correlativo !== body.correlativo ||
      existing.currency.trim() !== body.currency ||
      existing.total !== derived.total ||
      existing.paymentCondition !== body.paymentCondition ||
      existing.isCreditFiscal !== body.isCreditFiscal
    ) {
      throw new ConflictException(
        'Esta clave de idempotencia ya fue usada para registrar otra compra distinta.',
      );
    }

    const [supplier] = await tx
      .select()
      .from(counterparties)
      .where(
        and(
          eq(counterparties.id, existing.supplierId),
          eq(counterparties.organizationId, tenant.organizationId),
        ),
      )
      .limit(1);

    if (!supplier) {
      throw new Error('Supplier missing for idempotent purchase replay');
    }

    const existingObligations = await tx
      .select()
      .from(paymentObligations)
      .where(
        and(
          eq(paymentObligations.organizationId, tenant.organizationId),
          eq(paymentObligations.purchaseId, existing.id),
        ),
      )
      .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id));

    const hasOverdue = existingObligations.some((ob) => ob.dueDate < today);
    return {
      purchase: mapPurchaseRow(existing, supplier, tenant.userName, '0.00', hasOverdue),
      obligations: existingObligations.map((ob) => mapObligationRow(ob, '0.00')),
      warnings: [],
    };
  }

  private async nextInternalNumber(tx: OrganizationTx, organizationId: string): Promise<number> {
    const [row] = await tx
      .select({
        maxInternal: sql<string | number>`COALESCE(MAX(${purchases.internalNumber}), 0)`,
      })
      .from(purchases)
      .where(eq(purchases.organizationId, organizationId));

    return Number(row?.maxInternal ?? 0) + 1;
  }

  private async loadPaymentSummariesForPurchases(
    tx: OrganizationTx,
    organizationId: string,
    purchaseIds: string[],
    today: string,
  ): Promise<Map<string, { paidAmount: string; hasOverdue: boolean }>> {
    const result = new Map<string, { paidAmount: string; hasOverdue: boolean }>();
    if (purchaseIds.length === 0) return result;

    const obRows = await tx
      .select()
      .from(paymentObligations)
      .where(
        and(
          eq(paymentObligations.organizationId, organizationId),
          inArray(paymentObligations.purchaseId, purchaseIds),
        ),
      );

    const obIds = obRows.map((o) => o.id);
    const settledByObligation = new Map<string, Money>();
    if (obIds.length > 0) {
      const allocRows = await tx
        .select({
          obligationId: paymentAllocations.obligationId,
          paidAmount: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)::numeric(16,2)::text`,
        })
        .from(paymentAllocations)
        .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
        .where(and(inArray(paymentAllocations.obligationId, obIds), eq(payments.status, 'settled')))
        .groupBy(paymentAllocations.obligationId);

      for (const row of allocRows) {
        settledByObligation.set(row.obligationId, Money.fromString(row.paidAmount));
      }
    }

    for (const ob of obRows) {
      if (!ob.purchaseId) continue;
      const current = result.get(ob.purchaseId) ?? { paidAmount: '0.00', hasOverdue: false };
      const obPaid = settledByObligation.get(ob.id) ?? Money.zero();
      const nextPaid = Money.fromString(current.paidAmount).add(obPaid).toFixed();
      const isObOverdue = ob.status !== 'settled' && ob.dueDate < today;
      result.set(ob.purchaseId, {
        paidAmount: nextPaid,
        hasOverdue: current.hasOverdue || isObOverdue,
      });
    }

    return result;
  }
}

export function mapPurchaseRow(
  row: PurchaseRow,
  supplierRow: CounterpartyRow,
  createdByName: string | null | undefined,
  paidAmountRaw: string,
  hasOverdue = false,
): Purchase {
  const trimmedSeries = row.series.trim();
  const voucherNumber = formatVoucherId(trimmedSeries, row.correlativo);
  const currency = row.currency.trim() === 'USD' ? 'USD' : 'PEN';
  const totalPen =
    currency === 'USD' && row.exchangeRate
      ? convertToPen(row.total, row.exchangeRate).toFixed()
      : row.total;

  const totalMoney = Money.fromString(row.total);
  const paidMoney = Money.fromString(paidAmountRaw);
  const remainingMoney = totalMoney.sub(paidMoney);
  const clampedRemaining = remainingMoney.lt(Money.zero()) ? Money.zero() : remainingMoney;

  let paymentStatus: PurchasePaymentStatus = 'pending';
  if (row.status === 'voided') {
    paymentStatus = 'voided';
  } else if (paidMoney.gte(totalMoney)) {
    paymentStatus = 'paid';
  } else if (hasOverdue) {
    paymentStatus = 'overdue';
  } else if (paidMoney.isPositive()) {
    paymentStatus = 'partial';
  }

  return {
    id: row.id,
    organizationId: row.organizationId,
    supplierId: row.supplierId,
    supplier: {
      id: supplierRow.id,
      documentType: supplierRow.documentType,
      documentNumber: supplierRow.documentNumber,
      legalName: supplierRow.legalName,
      tradeName: supplierRow.tradeName ?? null,
    },
    voucherType: row.voucherType,
    series: trimmedSeries,
    correlativo: row.correlativo,
    voucherNumber,
    issueDate: row.issueDate,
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
    isCreditFiscal: row.isCreditFiscal,
    status: row.status,
    notes: row.notes ?? null,
    origin: row.origin,
    sunatStatus: row.sunatStatus,
    paymentStatus,
    paidAmount: paidMoney.toFixed(),
    remainingAmount: row.status === 'voided' ? '0.00' : clampedRemaining.toFixed(),
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    createdByName: createdByName?.trim() || 'Usuario',
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
    updatedBy: row.updatedBy ?? null,
  };
}
