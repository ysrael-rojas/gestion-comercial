import { randomUUID } from 'node:crypto';
import type {
  CheckPurchaseNumberQuery,
  CheckPurchaseNumberResponse,
  CreatePurchaseBody,
  CreatePurchaseResponse,
  ListPurchasesQuery,
  ListPurchasesResponse,
  Payment,
  PaymentObligation,
  PaymentReceiptAllocationSnapshot,
  PaymentReceiptPartSnapshot,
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
  type LedgerEntryRow,
  ledgerEntries,
  legalThresholds,
  type OrganizationTx,
  type PaymentAllocationRow,
  type PaymentObligationRow,
  type PurchaseRow,
  paymentAllocations,
  paymentMethodConfigs,
  paymentObligations,
  payments,
  purchases,
  taxRates,
  user,
  withOrganization,
} from '@gestion-comercial/db';
import {
  assertInstallmentsSumEqualsTotal,
  buildInstallmentScheduleByDueDate,
  businessDate,
  type CounterpartyDocumentType,
  calculateCashChange,
  convertToPen,
  DEFAULT_IGV_RATE,
  deriveSaleAmounts,
  evaluateBankingLaw,
  formatVoucherId,
  getCompatibleAccountKinds,
  getEffectivePaymentMethodLabel,
  type LegalThresholdRuleInput,
  Money,
  normalizeSeriesCode,
  type PaymentMethod,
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
import { isPgUniqueViolation } from '../config/config.mappers.js';
import {
  PaymentMethodsConfigService,
  pickCompatibleAccount,
} from '../config/payment-methods.service.js';
import { DatabaseService } from '../db/database.service.js';
import { mapLedgerEntryRow } from '../ledger/ledger.service.js';
import { PaymentReceiptsService } from '../payment-receipts/payment-receipts.service.js';
import {
  mapAllocationRow,
  mapObligationRow,
  mapPaymentRow,
  requireIdempotencyKey,
} from '../payments/payments.service.js';

const DOC_SHORT_LABELS: Record<CounterpartyDocumentType, string> = {
  '1': 'DNI',
  '6': 'RUC',
  '4': 'CE',
  '7': 'Pasaporte',
  '0': 'Sin doc.',
};

const PURCHASE_VOUCHER_ARTICLE: Record<VoucherType, string> = {
  '01': 'la factura',
  '03': 'la boleta de venta',
  '07': 'la nota de crédito',
  '08': 'la nota de débito',
  '12': 'el ticket',
};

function formatDisplayDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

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
      const activeIgvRate = await this.resolveIgvRateForDate(tx, today, true);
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
      const conditions = [...baseConditions];

      if (!isPageMode && query.cursor) {
        const pipeIdx = query.cursor.lastIndexOf('|');
        if (pipeIdx > 0) {
          const cursorDate = query.cursor.slice(0, pipeIdx);
          const cursorId = query.cursor.slice(pipeIdx + 1);
          if (/^\d{4}-\d{2}-\d{2}$/.test(cursorDate) && cursorId) {
            const cursorClause = or(
              lt(purchases.issueDate, cursorDate),
              and(eq(purchases.issueDate, cursorDate), lt(purchases.id, cursorId)),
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
            return [dirFn(purchases.series), dirFn(purchases.correlativo), desc(purchases.id)];
          case 'supplier':
            return [
              dirFn(sql`lower(${counterparties.legalName})`),
              desc(purchases.issueDate),
              desc(purchases.id),
            ];
          case 'total':
            return [dirFn(purchases.total), desc(purchases.issueDate), desc(purchases.id)];
          case 'status':
            return [dirFn(purchases.status), desc(purchases.issueDate), desc(purchases.id)];
          default:
            return [dirFn(purchases.issueDate), dirFn(purchases.id)];
        }
      })();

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
          .where(and(...conditions))
          .orderBy(...orderByClauses);

        const summaryByPurchaseId = await this.loadPaymentSummariesForPurchases(
          tx,
          tenant.organizationId,
          allRows.map((r) => r.purchase.id),
          today,
        );

        const filtered = allRows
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
      const nextCursor = hasMore && last ? `${last.issueDate}|${last.id}` : null;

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
    const idempotencyKey = rawIdempotencyKey?.trim() || null;
    if (idempotencyKey && idempotencyKey.length > 128) {
      throw new BadRequestException('La clave Idempotency-Key no puede exceder 128 caracteres.');
    }

    const today = businessDate();
    const normalizedSeries = normalizeSeriesCode(body.series);

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant.organizationId}, 4004))`,
        );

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

        const igvRate = await this.resolveIgvRateForDate(tx, issueDate);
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
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant.organizationId}, 4004))`,
        );

        await this.paymentMethodsConfig.ensureDefaults(tx, tenant.organizationId);

        const existingReplay = await this.findPayReplayByIdempotencyKey(
          tx,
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

        return this.recordPurchasePaymentInTx(
          tx,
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
            this.findPayReplayByIdempotencyKey(tx, tenant.organizationId, idempotencyKey),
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
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant.organizationId}, 4004))`,
      );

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

  private async recordPurchasePaymentInTx(
    tx: OrganizationTx,
    tenant: TenantContext,
    idempotencyKey: string,
    purchaseRow: PurchaseRow,
    supplier: CounterpartyRow,
    obligationRows: PaymentObligationRow[],
    paymentInput: PayPurchaseBody,
    today: string,
  ): Promise<PayPurchaseResponse> {
    let priorTotalSettled = Money.zero();
    let totalRemainingMoney = Money.zero();
    const obStates: Array<{
      row: PaymentObligationRow;
      priorSettled: Money;
      remaining: Money;
    }> = [];

    for (const ob of obligationRows) {
      const priorStr = await this.sumSettledAllocationsForObligation(tx, ob.id);
      const prior = Money.fromString(priorStr);
      const expected = Money.fromString(ob.expectedAmount);
      const rem = expected.sub(prior);
      const clampedRem = rem.isPositive() ? rem : Money.zero();
      priorTotalSettled = priorTotalSettled.add(prior);
      totalRemainingMoney = totalRemainingMoney.add(clampedRem);
      obStates.push({ row: ob, priorSettled: prior, remaining: clampedRem });
    }

    if (!totalRemainingMoney.isPositive()) {
      throw new ConflictException('Esta compra ya está pagada por completo.');
    }

    const normalizedParts =
      paymentInput.parts && paymentInput.parts.length > 0
        ? paymentInput.parts
        : paymentInput.method
          ? [
              {
                method: paymentInput.method,
                amount: paymentInput.amount ?? totalRemainingMoney.toFixed(),
                referenceNumber: paymentInput.referenceNumber ?? null,
                accountId: paymentInput.accountId,
              },
            ]
          : [];

    if (normalizedParts.length === 0) {
      throw new BadRequestException('Agrega al menos una forma de pago válida.');
    }

    let requestedMoney = Money.zero();
    for (const part of normalizedParts) {
      if (part.method === '013') {
        throw new BadRequestException(
          'Elige un medio de pago real (efectivo, Yape, Plin, transferencia o tarjeta) para registrar el pago.',
        );
      }
      requestedMoney = requestedMoney.add(Money.fromString(part.amount));
    }
    const normalizedAmount = requestedMoney.toFixed();

    if (!requestedMoney.isPositive()) {
      throw new BadRequestException('El monto del pago debe ser mayor a cero.');
    }

    if (requestedMoney.gt(totalRemainingMoney)) {
      throw new ConflictException(
        `El monto (${normalizedAmount}) supera el saldo pendiente (${totalRemainingMoney.toFixed()}) de esta compra.`,
      );
    }

    const paymentDate = paymentInput.paymentDate ?? today;
    if (paymentDate > today) {
      throw new BadRequestException({
        error: 'Fecha inválida',
        message: `La fecha del pago (${paymentDate}) no puede ser posterior a hoy (${today}).`,
        errors: [{ path: 'paymentDate', message: 'La fecha del pago no puede ser futura.' }],
      });
    }
    if (paymentDate < purchaseRow.issueDate) {
      throw new BadRequestException({
        error: 'Fecha inválida',
        message: `La fecha del pago (${paymentDate}) no puede ser anterior a la emisión del documento (${purchaseRow.issueDate}).`,
        errors: [
          { path: 'paymentDate', message: 'La fecha del pago no puede ser anterior a la emisión.' },
        ],
      });
    }

    const methodConfigRows = await tx
      .select()
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId));
    const methodConfigMap = new Map(methodConfigRows.map((cfg) => [cfg.method, cfg]));

    const purchaseCurrency = purchaseRow.currency.trim() === 'USD' ? 'USD' : 'PEN';
    const thresholds = await this.loadActiveThresholds(tx, purchaseRow.issueDate);

    const preparedParts: Array<{
      paymentId: string;
      partKey: string;
      method: PaymentMethod;
      methodLabel: string;
      referenceNumber: string | null;
      amountMoney: Money;
      amountText: string;
      account: Awaited<ReturnType<PurchasesService['resolveTargetAccount']>>;
    }> = [];
    let cashPartsTotal = Money.zero();

    for (let idx = 0; idx < normalizedParts.length; idx += 1) {
      const part = normalizedParts[idx];
      if (!part) continue;

      const methodConfig = methodConfigMap.get(part.method);
      if (!methodConfig?.isEnabled || methodConfig.method === '013') {
        throw new BadRequestException(
          'La forma de pago elegida no está habilitada en Configuración.',
        );
      }

      const referenceNumber = part.referenceNumber?.trim() || null;
      if (methodConfig.requiresReference && !referenceNumber) {
        throw new BadRequestException({
          error: 'Número de operación requerido',
          message: `Ingresa el número de operación para ${getEffectivePaymentMethodLabel(part.method, methodConfig.labelOverride)}.`,
          errors: [{ path: 'referenceNumber', message: 'Ingresa el número de operación.' }],
        });
      }

      const bankingCheck = evaluateBankingLaw({
        amount: purchaseRow.total,
        currency: purchaseCurrency,
        method: part.method,
        thresholds,
        issueDate: purchaseRow.issueDate,
      });

      if (!bankingCheck.isMethodAllowed) {
        const prefix = purchaseCurrency === 'USD' ? 'US$' : 'S/';
        throw new BadRequestException({
          error: 'Bancarización obligatoria',
          message: `Como esta compra es desde ${prefix} ${bankingCheck.thresholdAmount}, el pago debe salir por banco, Yape, Plin o tarjeta.`,
          errors: [{ path: 'method', message: 'Usa un medio de pago bancarizado.' }],
        });
      }

      const account = await this.resolveTargetAccount(
        tx,
        tenant,
        part.method,
        purchaseCurrency,
        part.accountId,
      );
      const amountMoney = Money.fromString(part.amount);
      if (part.method === '008') {
        cashPartsTotal = cashPartsTotal.add(amountMoney);
      }

      preparedParts.push({
        paymentId: randomUUID(),
        partKey: normalizedParts.length === 1 ? idempotencyKey : `${idempotencyKey}:part:${idx}`,
        method: part.method,
        methodLabel: getEffectivePaymentMethodLabel(part.method, methodConfig.labelOverride),
        referenceNumber,
        amountMoney,
        amountText: amountMoney.toFixed(),
        account,
      });
    }

    let cashTendered: string | null = null;
    let cashChange: string | null = null;
    if (paymentInput.cashTendered !== undefined) {
      if (!cashPartsTotal.isPositive()) {
        throw new BadRequestException(
          'El efectivo recibido solo aplica cuando al menos una parte se paga en Efectivo.',
        );
      }
      try {
        const computedChange = calculateCashChange(
          cashPartsTotal.toFixed(),
          paymentInput.cashTendered,
        );
        cashTendered = computedChange.tendered;
        cashChange = computedChange.change;
      } catch (err) {
        throw new BadRequestException(
          err instanceof Error ? err.message : 'Efectivo recibido insuficiente.',
        );
      }
    }

    // Compute deterministic FIFO allocation plan before inserting receipt & payments
    const obRemainingMutable = obStates.map((s) => s.remaining);
    const obDeltaAlloc = obStates.map(() => Money.zero());
    const allocPlan: Array<{
      paymentId: string;
      obligationIndex: number;
      obligationId: string;
      allocatedMoney: Money;
    }> = [];

    for (const p of preparedParts) {
      let partLeft = p.amountMoney;
      for (let obIdx = 0; obIdx < obStates.length; obIdx += 1) {
        if (!partLeft.isPositive()) break;
        const obRem = obRemainingMutable[obIdx];
        const obState = obStates[obIdx];
        if (!obRem || !obState || !obRem.isPositive()) continue;

        const allocMoney = partLeft.lte(obRem) ? partLeft : obRem;
        obRemainingMutable[obIdx] = obRem.sub(allocMoney);
        obDeltaAlloc[obIdx] = (obDeltaAlloc[obIdx] ?? Money.zero()).add(allocMoney);
        allocPlan.push({
          paymentId: p.paymentId,
          obligationIndex: obIdx,
          obligationId: obState.row.id,
          allocatedMoney: allocMoney,
        });
        partLeft = partLeft.sub(allocMoney);
      }
    }

    const totalInstallments = obStates.length;
    const receiptAllocations: PaymentReceiptAllocationSnapshot[] = [];
    for (let i = 0; i < obStates.length; i += 1) {
      const obState = obStates[i];
      const delta = obDeltaAlloc[i];
      const remAfter = obRemainingMutable[i];
      if (!obState || !delta || !remAfter || !delta.isPositive()) continue;
      receiptAllocations.push({
        obligationId: obState.row.id,
        installmentNumber: i + 1,
        totalInstallments,
        dueDate: obState.row.dueDate,
        allocatedAmount: delta.toFixed(),
        remainingAfter: remAfter.toFixed(),
      });
    }

    const voucherNumber = formatVoucherId(purchaseRow.series.trim(), purchaseRow.correlativo);
    const receiptPartsSnapshot: PaymentReceiptPartSnapshot[] = preparedParts.map((p) => ({
      paymentId: p.paymentId,
      method: p.method,
      methodLabel: p.methodLabel,
      accountName: p.account.name,
      amount: p.amountText,
      referenceNumber: p.referenceNumber,
    }));

    const remainingBalanceAfter = totalRemainingMoney.sub(requestedMoney);
    const createdReceipt = await this.paymentReceiptsService.issueReceiptInTx(tx, {
      organizationId: tenant.organizationId,
      direction: 'out',
      saleId: null,
      purchaseId: purchaseRow.id,
      paymentDate,
      currency: purchaseCurrency,
      totalAmount: normalizedAmount,
      voucherType: purchaseRow.voucherType,
      voucherNumber,
      counterpartyName: supplier.tradeName?.trim() || supplier.legalName,
      counterpartyDocument:
        supplier.documentType !== '0'
          ? `${DOC_SHORT_LABELS[supplier.documentType]} ${supplier.documentNumber}`
          : null,
      recordedByName: tenant.userName,
      cashTendered,
      cashChange,
      remainingBalanceAfter: remainingBalanceAfter.isPositive()
        ? remainingBalanceAfter.toFixed()
        : '0.00',
      note: paymentInput.note?.trim() || null,
      parts: receiptPartsSnapshot,
      allocations: receiptAllocations,
      idempotencyKey,
      createdBy: tenant.userId,
    });

    const mappedPayments: Payment[] = [];
    let firstLedger: LedgerEntryRow | null = null;
    let firstLedgerPart: (typeof preparedParts)[number] | null = null;

    for (const p of preparedParts) {
      const [createdPayment] = await tx
        .insert(payments)
        .values({
          id: p.paymentId,
          organizationId: tenant.organizationId,
          direction: 'out',
          kind: 'purchase',
          saleId: null,
          purchaseId: purchaseRow.id,
          receiptId: createdReceipt.id,
          accountId: p.account.id,
          method: p.method,
          referenceNumber: p.referenceNumber,
          amount: p.amountText,
          currency: purchaseCurrency,
          exchangeRate: purchaseRow.exchangeRate ?? null,
          paymentDate,
          status: 'settled',
          idempotencyKey: p.partKey,
          note: paymentInput.note?.trim() || null,
          createdBy: tenant.userId,
        })
        .returning();

      if (!createdPayment) {
        throw new Error('Failed to insert purchase payment');
      }

      mappedPayments.push(
        mapPaymentRow(
          createdPayment,
          p.account.name,
          p.methodLabel,
          tenant.userName,
          createdReceipt.receiptNumber,
        ),
      );

      const occurredAt = new Date();
      const [createdLedger] = await tx
        .insert(ledgerEntries)
        .values({
          organizationId: tenant.organizationId,
          accountId: p.account.id,
          direction: 'out',
          amount: p.amountText,
          currency: p.account.currency.trim(),
          occurredAt,
          businessDate: paymentDate,
          sourceType: 'payment',
          sourcePaymentId: createdPayment.id,
          sourceCashSessionId: null,
          sourceAdjustmentId: null,
          idempotencyKey: `payment:${p.partKey}`,
          note: `Pago compra ${voucherNumber} - ${supplier.legalName}`,
          createdBy: tenant.userId,
        })
        .returning();

      if (!createdLedger) {
        throw new Error('Failed to insert ledger entry for purchase payment');
      }

      if (!firstLedger) {
        firstLedger = createdLedger;
        firstLedgerPart = p;
      }
    }

    let firstAllocation: PaymentAllocationRow | null = null;
    for (const item of allocPlan) {
      const [insertedAlloc] = await tx
        .insert(paymentAllocations)
        .values({
          organizationId: tenant.organizationId,
          paymentId: item.paymentId,
          obligationId: item.obligationId,
          allocatedAmount: item.allocatedMoney.toFixed(),
        })
        .returning();

      if (!insertedAlloc) {
        throw new Error('Failed to insert purchase payment allocation');
      }
      if (!firstAllocation) {
        firstAllocation = insertedAlloc;
      }
    }

    let primaryUpdatedObligation: PaymentObligationRow | null = null;
    let primarySettledText = '0.00';
    let hasOverdueAfter = false;

    for (let i = 0; i < obStates.length; i += 1) {
      const obState = obStates[i];
      const delta = obDeltaAlloc[i];
      if (!obState) continue;

      if (!delta?.isPositive()) {
        if (obState.row.status !== 'settled' && obState.row.dueDate < today) {
          hasOverdueAfter = true;
        }
        continue;
      }

      const newObSettled = obState.priorSettled.add(delta);
      const nextStatus = newObSettled.gte(Money.fromString(obState.row.expectedAmount))
        ? 'settled'
        : 'partial';

      const [updatedOb] = await tx
        .update(paymentObligations)
        .set({ status: nextStatus })
        .where(eq(paymentObligations.id, obState.row.id))
        .returning();

      if (!updatedOb) {
        throw new Error('Failed to update purchase obligation status');
      }

      if (!primaryUpdatedObligation) {
        primaryUpdatedObligation = updatedOb;
        primarySettledText = newObSettled.toFixed();
      }
      if (updatedOb.status !== 'settled' && updatedOb.dueDate < today) {
        hasOverdueAfter = true;
      }
    }

    const primaryPayment = mappedPayments[0];
    if (
      !primaryPayment ||
      !firstAllocation ||
      !primaryUpdatedObligation ||
      !firstLedger ||
      !firstLedgerPart
    ) {
      throw new Error('Failed to allocate purchase payment');
    }

    const [purchaseAuthor] = await tx
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, purchaseRow.createdBy))
      .limit(1);

    const newTotalPaidText = priorTotalSettled.add(requestedMoney).toFixed();

    return {
      purchase: mapPurchaseRow(
        purchaseRow,
        supplier,
        purchaseAuthor?.name,
        newTotalPaidText,
        hasOverdueAfter,
      ),
      payment: primaryPayment,
      payments: mappedPayments,
      obligation: mapObligationRow(primaryUpdatedObligation, primarySettledText),
      allocation: mapAllocationRow(firstAllocation),
      ledgerEntry: mapLedgerEntryRow(
        firstLedger,
        firstLedgerPart.account.name,
        firstLedgerPart.account.kind,
        tenant.userName,
      ),
      receipt: createdReceipt,
    };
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

    const mappedObligations: PaymentObligation[] = [];
    let totalPaid = Money.zero();
    let hasOverdue = false;

    for (const obRow of obligationRows) {
      const settledStr = await this.sumSettledAllocationsForObligation(tx, obRow.id);
      totalPaid = totalPaid.add(Money.fromString(settledStr));
      if (obRow.status !== 'settled' && obRow.dueDate < today) {
        hasOverdue = true;
      }
      mappedObligations.push(mapObligationRow(obRow, settledStr));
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

  private async resolveTargetAccount(
    tx: OrganizationTx,
    tenant: TenantContext,
    method: PaymentMethod,
    currency: 'PEN' | 'USD',
    explicitAccountId?: string,
  ) {
    const allowedKinds = getCompatibleAccountKinds(method);

    if (explicitAccountId) {
      const [explicit] = await tx
        .select()
        .from(accounts)
        .where(
          and(
            eq(accounts.id, explicitAccountId),
            eq(accounts.organizationId, tenant.organizationId),
          ),
        )
        .limit(1);

      if (!explicit) {
        throw new NotFoundException('No encontramos la cuenta seleccionada.');
      }
      if (!explicit.isActive) {
        throw new ConflictException('La cuenta seleccionada está desactivada.');
      }
      if (explicit.currency.trim() !== currency) {
        throw new BadRequestException(
          `La cuenta elegida está en ${explicit.currency.trim()} y la compra es en ${currency}.`,
        );
      }
      if (tenant.role === 'cashier' && explicit.kind !== 'cash_box') {
        throw new ForbiddenException(
          'Tu perfil de Cajero solo puede registrar salidas desde cajas físicas.',
        );
      }
      if (allowedKinds.length > 0 && !allowedKinds.includes(explicit.kind)) {
        throw new BadRequestException('La cuenta elegida no corresponde a esta forma de pago.');
      }
      return explicit;
    }

    const orgAccounts = await tx
      .select()
      .from(accounts)
      .where(and(eq(accounts.organizationId, tenant.organizationId), eq(accounts.isActive, true)))
      .orderBy(asc(accounts.name));

    const roleFiltered =
      tenant.role === 'cashier'
        ? orgAccounts.filter((acc) => acc.kind === 'cash_box')
        : orgAccounts;
    const currencyAccounts = roleFiltered.filter((acc) => acc.currency.trim() === currency);
    const chosen = pickCompatibleAccount(method, currencyAccounts);

    if (!chosen) {
      if (tenant.role === 'cashier' && !allowedKinds.includes('cash_box')) {
        throw new ForbiddenException(
          'Tu perfil de Cajero solo puede pagar desde cajas físicas. Pídele al Administrador pagar por banco o billetera.',
        );
      }
      if (allowedKinds.includes('cash_box')) {
        throw new ConflictException(
          `Te falta crear tu caja en ${currency} para poder pagar en efectivo.`,
        );
      }
      throw new ConflictException(
        `Te falta crear una cuenta compatible en ${currency} (billetera Yape/Plin o banco) en Cajas y bancos.`,
      );
    }

    return chosen;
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
      if (allowDefaultFallback) return DEFAULT_IGV_RATE;
      throw new BadRequestException(
        `No encontramos una tasa de IGV vigente para la fecha ${formatDisplayDate(issueDate)}. Regístrala en Configuración → Impuestos y límites.`,
      );
    }

    return rateRow.rate;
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

  private async sumSettledAllocationsForObligation(
    tx: OrganizationTx,
    obligationId: string,
  ): Promise<string> {
    const [row] = await tx
      .select({
        total: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)::numeric(16,2)::text`,
      })
      .from(paymentAllocations)
      .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
      .where(
        and(eq(paymentAllocations.obligationId, obligationId), eq(payments.status, 'settled')),
      );

    return Money.fromString(row?.total ?? '0.00').toFixed();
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

  private async findPayReplayByIdempotencyKey(
    tx: OrganizationTx,
    organizationId: string,
    idempotencyKey: string,
  ): Promise<PayPurchaseResponse | null> {
    const existingReceipt = await this.paymentReceiptsService.findByIdempotencyKeyInTx(
      tx,
      organizationId,
      idempotencyKey,
    );

    const matchingPayments = existingReceipt
      ? await tx
          .select()
          .from(payments)
          .where(
            and(
              eq(payments.organizationId, organizationId),
              eq(payments.receiptId, existingReceipt.id),
            ),
          )
          .orderBy(asc(payments.createdAt), asc(payments.idempotencyKey))
      : await tx
          .select()
          .from(payments)
          .where(
            and(
              eq(payments.organizationId, organizationId),
              eq(payments.idempotencyKey, idempotencyKey),
            ),
          )
          .limit(1);

    const firstPayment = matchingPayments[0];
    if (!firstPayment?.purchaseId) {
      return null;
    }

    const receipt =
      existingReceipt ??
      (firstPayment.receiptId
        ? await this.paymentReceiptsService.findByIdInTx(tx, organizationId, firstPayment.receiptId)
        : null);
    if (!receipt) return null;

    const [purchaseJoined] = await tx
      .select({
        purchase: purchases,
        supplier: counterparties,
        createdByName: user.name,
      })
      .from(purchases)
      .innerJoin(counterparties, eq(purchases.supplierId, counterparties.id))
      .leftJoin(user, eq(purchases.createdBy, user.id))
      .where(eq(purchases.id, firstPayment.purchaseId))
      .limit(1);

    const paymentIds = matchingPayments.map((p) => p.id);
    const allocRows = await tx
      .select()
      .from(paymentAllocations)
      .where(
        and(
          eq(paymentAllocations.organizationId, organizationId),
          inArray(paymentAllocations.paymentId, paymentIds),
        ),
      )
      .orderBy(asc(paymentAllocations.createdAt), asc(paymentAllocations.id));

    const firstAlloc = allocRows[0];
    if (!purchaseJoined || !firstAlloc) return null;

    const [obligationRow] = await tx
      .select()
      .from(paymentObligations)
      .where(eq(paymentObligations.id, firstAlloc.obligationId))
      .limit(1);

    const [ledgerRow] = await tx
      .select()
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.organizationId, organizationId),
          eq(ledgerEntries.sourcePaymentId, firstPayment.id),
          eq(ledgerEntries.direction, firstPayment.direction),
        ),
      )
      .limit(1);

    if (!obligationRow || !ledgerRow) {
      return null;
    }

    const accountIds = [...new Set(matchingPayments.map((p) => p.accountId))];
    const accountRows = await tx.select().from(accounts).where(inArray(accounts.id, accountIds));
    const accountMap = new Map(accountRows.map((a) => [a.id, a]));

    const configRows = await tx
      .select()
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, organizationId));
    const configMap = new Map(configRows.map((c) => [c.method, c.labelOverride]));

    const [author] = await tx
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, firstPayment.createdBy))
      .limit(1);
    const authorName = author?.name ?? 'Usuario';

    const mappedPayments = matchingPayments.map((p) => {
      const acc = accountMap.get(p.accountId);
      const methodLabel = getEffectivePaymentMethodLabel(p.method, configMap.get(p.method) ?? null);
      return mapPaymentRow(
        p,
        acc?.name ?? 'Cuenta',
        methodLabel,
        authorName,
        receipt.receiptNumber,
      );
    });

    const firstAccount = accountMap.get(firstPayment.accountId);
    const firstMappedPayment = mappedPayments[0];
    if (!firstAccount || !firstMappedPayment) return null;

    const today = businessDate();
    const summaryMap = await this.loadPaymentSummariesForPurchases(
      tx,
      organizationId,
      [purchaseJoined.purchase.id],
      today,
    );
    const purchaseSummary = summaryMap.get(purchaseJoined.purchase.id);
    const obSettledAmount = await this.sumSettledAllocationsForObligation(tx, obligationRow.id);

    return {
      purchase: mapPurchaseRow(
        purchaseJoined.purchase,
        purchaseJoined.supplier,
        purchaseJoined.createdByName,
        purchaseSummary?.paidAmount ?? obSettledAmount,
        purchaseSummary?.hasOverdue ?? false,
      ),
      payment: firstMappedPayment,
      payments: mappedPayments,
      obligation: mapObligationRow(obligationRow, obSettledAmount),
      allocation: mapAllocationRow(firstAlloc),
      ledgerEntry: mapLedgerEntryRow(ledgerRow, firstAccount.name, firstAccount.kind, authorName),
      receipt,
    };
  }
}

function assertPayPurchaseReplayMatches(
  existing: PayPurchaseResponse,
  purchaseId: string,
  body: PayPurchaseBody,
): void {
  const samePurchase = existing.payment.purchaseId === purchaseId;
  const sameParts =
    body.parts && body.parts.length > 0
      ? existing.payments.length === body.parts.length &&
        body.parts.every(
          (p, i) =>
            existing.payments[i]?.method === p.method &&
            Money.fromString(existing.payments[i]?.amount ?? '0.00').equals(
              Money.fromString(p.amount),
            ),
        )
      : existing.payments.length === 1 &&
        existing.payment.method === body.method &&
        (body.amount
          ? Money.fromString(existing.payment.amount).equals(Money.fromString(body.amount))
          : true);

  if (!samePurchase || !sameParts) {
    throw new ConflictException(
      'Ya existe otro pago distinto registrado con la misma clave de idempotencia.',
    );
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
