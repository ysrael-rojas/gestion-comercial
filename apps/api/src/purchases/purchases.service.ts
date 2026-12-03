import type {
  CheckPurchaseNumberQuery,
  CheckPurchaseNumberResponse,
  CreatePurchaseBody,
  CreatePurchaseResponse,
  ListPurchasesQuery,
  ListPurchasesResponse,
  PayPurchaseBody,
  PayPurchaseResponse,
  Purchase,
  PurchaseDetail,
  PurchaseFormContextResponse,
  PurchaseImmediatePaymentInput,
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
  legalThresholds,
  type OrganizationTx,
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
  businessDate,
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
import {
  mapAllocationRow,
  mapObligationRow,
  mapPaymentRow,
  requireIdempotencyKey,
} from '../payments/payments.service.js';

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

function addDaysToIsoDate(isoDate: string, days: number): string {
  if (days <= 0) return isoDate;
  const parts = isoDate.split('-').map((p) => Number.parseInt(p, 10));
  const year = parts[0] ?? 2026;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return dt.toISOString().slice(0, 10);
}

@Injectable()
export class PurchasesService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(PaymentMethodsConfigService)
    private readonly paymentMethodsConfig: PaymentMethodsConfigService,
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
      const conditions = [eq(purchases.organizationId, tenant.organizationId)];

      if (query.from) {
        conditions.push(gte(purchases.issueDate, query.from));
      }
      if (query.to) {
        conditions.push(lte(purchases.issueDate, query.to));
      }
      if (query.supplierId) {
        conditions.push(eq(purchases.supplierId, query.supplierId));
      }
      if (query.status) {
        conditions.push(eq(purchases.status, query.status));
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
          conditions.push(searchClause);
        }
      }

      if (query.cursor) {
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

      const rows = await tx
        .select({
          purchase: purchases,
          supplier: counterparties,
          createdByName: user.name,
        })
        .from(purchases)
        .innerJoin(counterparties, eq(purchases.supplierId, counterparties.id))
        .leftJoin(user, eq(purchases.createdBy, user.id))
        .where(and(...conditions))
        .orderBy(desc(purchases.issueDate), desc(purchases.id))
        .limit(query.limit + 1);

      const hasMore = rows.length > query.limit;
      const sliced = hasMore ? rows.slice(0, query.limit) : rows;
      const last = sliced[sliced.length - 1]?.purchase;
      const nextCursor = hasMore && last ? `${last.issueDate}|${last.id}` : null;

      const paidByPurchaseId = await this.loadPaidAmountsForPurchases(
        tx,
        tenant.organizationId,
        sliced.map((r) => r.purchase.id),
      );

      return {
        items: sliced.map((r) =>
          mapPurchaseRow(
            r.purchase,
            r.supplier,
            r.createdByName,
            paidByPurchaseId.get(r.purchase.id) ?? '0.00',
          ),
        ),
        nextCursor,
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
    rawIdempotencyKey: string | undefined,
    body: CreatePurchaseBody,
  ): Promise<CreatePurchaseResponse> {
    if (body.payment && !tenant.ability.can('create', 'OutgoingPayment')) {
      throw new ForbiddenException('Tu perfil no tiene permiso para registrar pagos de compras.');
    }

    const idempotencyKey = body.payment ? requireIdempotencyKey(rawIdempotencyKey) : undefined;
    const today = businessDate();
    const normalizedSeries = normalizeSeriesCode(body.series);

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant.organizationId}, 4004))`,
        );

        await this.paymentMethodsConfig.ensureDefaults(tx, tenant.organizationId);

        if (idempotencyKey && body.payment) {
          const existingReplay = await this.findCreateReplayByIdempotencyKey(
            tx,
            tenant.organizationId,
            idempotencyKey,
          );
          if (existingReplay) {
            assertCreatePurchaseReplayMatches(existingReplay, body, normalizedSeries);
            return existingReplay;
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
            isCreditFiscal: body.isCreditFiscal,
            status: 'confirmed',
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

        const defaultDueDate = addDaysToIsoDate(issueDate, supplier.paymentTermsDays);
        const installmentSchedule = body.installments
          ? (() => {
              try {
                assertInstallmentsSumEqualsTotal(derived.total, body.installments);
              } catch (err) {
                throw new BadRequestException(
                  err instanceof Error
                    ? err.message
                    : 'La suma de las cuotas debe coincidir con el total de la compra.',
                );
              }
              return body.installments.map((item) => ({
                dueDate: item.dueDate,
                expectedAmount: Money.fromString(item.amount).toFixed(),
              }));
            })()
          : [{ dueDate: defaultDueDate, expectedAmount: derived.total }];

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

        const createdObligation = insertedObligations[0];
        if (!createdObligation) {
          throw new Error('Failed to insert purchase payment obligation');
        }

        if (body.payment && idempotencyKey) {
          const paymentRes = await this.recordPurchasePaymentInTx(
            tx,
            tenant,
            idempotencyKey,
            createdPurchase,
            supplier,
            createdObligation,
            body.payment,
            today,
          );

          return {
            purchase: paymentRes.purchase,
            obligation: paymentRes.obligation,
            payment: paymentRes.payment,
            allocation: paymentRes.allocation,
            ledgerEntry: paymentRes.ledgerEntry,
            warnings: numberCheck.warnings,
          };
        }

        return {
          purchase: mapPurchaseRow(createdPurchase, supplier, tenant.userName, '0.00'),
          obligation: mapObligationRow(createdObligation, '0.00'),
          payment: null,
          allocation: null,
          ledgerEntry: null,
          warnings: numberCheck.warnings,
        };
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        if (idempotencyKey && body.payment) {
          const replayed = await withOrganization(
            this.database.db,
            tenant.organizationId,
            async (tx) =>
              this.findCreateReplayByIdempotencyKey(tx, tenant.organizationId, idempotencyKey),
          );
          if (replayed) {
            assertCreatePurchaseReplayMatches(replayed, body, normalizedSeries);
            return replayed;
          }
        }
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
        'El pago en cuotas a proveedores estará disponible en una próxima actualización.',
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

        const candidateObligations = await tx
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

        let obligationRow =
          candidateObligations.find((item) => item.status !== 'settled') ?? candidateObligations[0];

        if (!obligationRow) {
          const dueDate = addDaysToIsoDate(purchaseRow.issueDate, supplier.paymentTermsDays);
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
          obligationRow = createdObligation;
        }

        return this.recordPurchasePaymentInTx(
          tx,
          tenant,
          idempotencyKey,
          purchaseRow,
          supplier,
          obligationRow,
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

      for (const paymentRow of settledPayments) {
        await tx.update(payments).set({ status: 'reversed' }).where(eq(payments.id, paymentRow.id));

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

      const trimmedReason = body.reason?.trim();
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
    obligationRow: PaymentObligationRow,
    paymentInput: PurchaseImmediatePaymentInput,
    today: string,
  ): Promise<PayPurchaseResponse> {
    if (paymentInput.method === '013') {
      throw new BadRequestException(
        'El pago en cuotas a proveedores estará disponible en una próxima actualización.',
      );
    }

    const [methodConfig] = await tx
      .select()
      .from(paymentMethodConfigs)
      .where(
        and(
          eq(paymentMethodConfigs.organizationId, tenant.organizationId),
          eq(paymentMethodConfigs.method, paymentInput.method),
        ),
      )
      .limit(1);

    if (!methodConfig?.isEnabled || methodConfig.method === '013') {
      throw new BadRequestException(
        'La forma de pago elegida no está habilitada en Configuración.',
      );
    }

    const referenceNumber = paymentInput.referenceNumber?.trim() || null;
    if (methodConfig.requiresReference && !referenceNumber) {
      throw new BadRequestException({
        error: 'Número de operación requerido',
        message: 'Ingresa el número de operación para esta forma de pago.',
        errors: [{ path: 'referenceNumber', message: 'Ingresa el número de operación.' }],
      });
    }

    const purchaseCurrency = purchaseRow.currency.trim() === 'USD' ? 'USD' : 'PEN';
    const thresholds = await this.loadActiveThresholds(tx, purchaseRow.issueDate);
    const bankingCheck = evaluateBankingLaw({
      amount: purchaseRow.total,
      currency: purchaseCurrency,
      method: paymentInput.method,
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

    const priorSettledAmount = await this.sumSettledAllocationsForObligation(tx, obligationRow.id);
    const remainingMoney = Money.fromString(obligationRow.expectedAmount).sub(
      Money.fromString(priorSettledAmount),
    );

    if (!remainingMoney.isPositive()) {
      throw new ConflictException('Esta compra ya está pagada por completo.');
    }

    const normalizedAmount = paymentInput.amount
      ? Money.fromString(paymentInput.amount).toFixed()
      : remainingMoney.toFixed();
    const requestedMoney = Money.fromString(normalizedAmount);

    if (!requestedMoney.isPositive()) {
      throw new BadRequestException('El monto del pago debe ser mayor a cero.');
    }

    if (requestedMoney.gt(remainingMoney)) {
      throw new ConflictException(
        `El monto (${normalizedAmount}) supera el saldo pendiente (${remainingMoney.toFixed()}) de esta compra.`,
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

    const account = await this.resolveTargetAccount(
      tx,
      tenant,
      paymentInput.method,
      purchaseCurrency,
      paymentInput.accountId,
    );

    const [createdPayment] = await tx
      .insert(payments)
      .values({
        organizationId: tenant.organizationId,
        direction: 'out',
        kind: 'purchase',
        saleId: null,
        purchaseId: purchaseRow.id,
        accountId: account.id,
        method: paymentInput.method,
        referenceNumber,
        amount: normalizedAmount,
        currency: purchaseCurrency,
        exchangeRate: purchaseRow.exchangeRate ?? null,
        paymentDate,
        status: 'settled',
        idempotencyKey,
        note: paymentInput.note?.trim() || null,
        createdBy: tenant.userId,
      })
      .returning();

    if (!createdPayment) {
      throw new Error('Failed to insert purchase payment');
    }

    const [createdAllocation] = await tx
      .insert(paymentAllocations)
      .values({
        organizationId: tenant.organizationId,
        paymentId: createdPayment.id,
        obligationId: obligationRow.id,
        allocatedAmount: normalizedAmount,
      })
      .returning();

    if (!createdAllocation) {
      throw new Error('Failed to insert purchase payment allocation');
    }

    const newSettledMoney = Money.fromString(priorSettledAmount).add(requestedMoney);
    const nextStatus = newSettledMoney.gte(Money.fromString(obligationRow.expectedAmount))
      ? 'settled'
      : 'partial';

    const [updatedObligation] = await tx
      .update(paymentObligations)
      .set({ status: nextStatus })
      .where(eq(paymentObligations.id, obligationRow.id))
      .returning();

    if (!updatedObligation) {
      throw new Error('Failed to update purchase obligation status');
    }

    const voucherNumber = formatVoucherId(purchaseRow.series.trim(), purchaseRow.correlativo);
    const occurredAt = new Date();
    const [createdLedger] = await tx
      .insert(ledgerEntries)
      .values({
        organizationId: tenant.organizationId,
        accountId: account.id,
        direction: 'out',
        amount: normalizedAmount,
        currency: account.currency.trim(),
        occurredAt,
        businessDate: sql`(${occurredAt.toISOString()}::timestamptz AT TIME ZONE 'America/Lima')::date`,
        sourceType: 'payment',
        sourcePaymentId: createdPayment.id,
        sourceCashSessionId: null,
        sourceAdjustmentId: null,
        idempotencyKey: `payment:${idempotencyKey}`,
        note: `Pago compra ${voucherNumber} - ${supplier.legalName}`,
        createdBy: tenant.userId,
      })
      .returning();

    if (!createdLedger) {
      throw new Error('Failed to insert ledger entry for purchase payment');
    }

    const methodLabel = getEffectivePaymentMethodLabel(
      createdPayment.method,
      methodConfig.labelOverride,
    );
    const [purchaseAuthor] = await tx
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, purchaseRow.createdBy))
      .limit(1);

    const newSettledText = newSettledMoney.toFixed();

    return {
      purchase: mapPurchaseRow(purchaseRow, supplier, purchaseAuthor?.name, newSettledText),
      payment: mapPaymentRow(createdPayment, account.name, methodLabel, tenant.userName),
      obligation: mapObligationRow(updatedObligation, newSettledText),
      allocation: mapAllocationRow(createdAllocation),
      ledgerEntry: mapLedgerEntryRow(createdLedger, account.name, account.kind, tenant.userName),
    };
  }

  private async getDetailInTx(
    tx: OrganizationTx,
    organizationId: string,
    purchaseId: string,
  ): Promise<PurchaseDetail> {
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

    const [obligationRow] = await tx
      .select()
      .from(paymentObligations)
      .where(
        and(
          eq(paymentObligations.organizationId, organizationId),
          eq(paymentObligations.purchaseId, purchaseId),
        ),
      )
      .limit(1);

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
      .where(and(eq(payments.organizationId, organizationId), eq(payments.purchaseId, purchaseId)))
      .orderBy(desc(payments.createdAt), desc(payments.id));

    const settledAmount = obligationRow
      ? await this.sumSettledAllocationsForObligation(tx, obligationRow.id)
      : '0.00';

    return {
      ...mapPurchaseRow(row.purchase, row.supplier, row.createdByName, settledAmount),
      obligation: obligationRow ? mapObligationRow(obligationRow, settledAmount) : null,
      payments: paymentRows.map((p) =>
        mapPaymentRow(
          p.payment,
          p.accountName,
          getEffectivePaymentMethodLabel(p.payment.method, p.labelOverride),
          p.createdByName,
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

  private async loadPaidAmountsForPurchases(
    tx: OrganizationTx,
    organizationId: string,
    purchaseIds: string[],
  ): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (purchaseIds.length === 0) return result;

    const rows = await tx
      .select({
        purchaseId: paymentObligations.purchaseId,
        paidAmount: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)::numeric(16,2)::text`,
      })
      .from(paymentObligations)
      .innerJoin(paymentAllocations, eq(paymentAllocations.obligationId, paymentObligations.id))
      .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
      .where(
        and(
          eq(paymentObligations.organizationId, organizationId),
          inArray(paymentObligations.purchaseId, purchaseIds),
          eq(payments.status, 'settled'),
        ),
      )
      .groupBy(paymentObligations.purchaseId);

    for (const row of rows) {
      if (row.purchaseId) {
        result.set(row.purchaseId, Money.fromString(row.paidAmount).toFixed());
      }
    }

    return result;
  }

  private async findCreateReplayByIdempotencyKey(
    tx: OrganizationTx,
    organizationId: string,
    idempotencyKey: string,
  ): Promise<CreatePurchaseResponse | null> {
    const payReplay = await this.findPayReplayByIdempotencyKey(tx, organizationId, idempotencyKey);
    if (!payReplay) return null;

    return {
      purchase: payReplay.purchase,
      obligation: payReplay.obligation,
      payment: payReplay.payment,
      allocation: payReplay.allocation,
      ledgerEntry: payReplay.ledgerEntry,
      warnings: [],
    };
  }

  private async findPayReplayByIdempotencyKey(
    tx: OrganizationTx,
    organizationId: string,
    idempotencyKey: string,
  ): Promise<PayPurchaseResponse | null> {
    const [paymentRow] = await tx
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.organizationId, organizationId),
          eq(payments.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);

    if (!paymentRow?.purchaseId) {
      return null;
    }

    const [purchaseJoined] = await tx
      .select({
        purchase: purchases,
        supplier: counterparties,
        createdByName: user.name,
      })
      .from(purchases)
      .innerJoin(counterparties, eq(purchases.supplierId, counterparties.id))
      .leftJoin(user, eq(purchases.createdBy, user.id))
      .where(eq(purchases.id, paymentRow.purchaseId))
      .limit(1);

    const [allocationRow] = await tx
      .select()
      .from(paymentAllocations)
      .where(eq(paymentAllocations.paymentId, paymentRow.id))
      .limit(1);

    const [obligationRow] = allocationRow
      ? await tx
          .select()
          .from(paymentObligations)
          .where(eq(paymentObligations.id, allocationRow.obligationId))
          .limit(1)
      : [];

    const [ledgerRow] = await tx
      .select()
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.organizationId, organizationId),
          eq(ledgerEntries.sourcePaymentId, paymentRow.id),
          eq(ledgerEntries.direction, paymentRow.direction),
        ),
      )
      .limit(1);

    const [accountRow] = await tx
      .select()
      .from(accounts)
      .where(eq(accounts.id, paymentRow.accountId))
      .limit(1);

    const [configRow] = await tx
      .select()
      .from(paymentMethodConfigs)
      .where(
        and(
          eq(paymentMethodConfigs.organizationId, organizationId),
          eq(paymentMethodConfigs.method, paymentRow.method),
        ),
      )
      .limit(1);

    const [author] = await tx
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, paymentRow.createdBy))
      .limit(1);

    if (!purchaseJoined || !allocationRow || !obligationRow || !ledgerRow || !accountRow) {
      return null;
    }

    const settledAmount = await this.sumSettledAllocationsForObligation(tx, obligationRow.id);
    const methodLabel = getEffectivePaymentMethodLabel(paymentRow.method, configRow?.labelOverride);
    const authorName = author?.name ?? 'Usuario';

    return {
      purchase: mapPurchaseRow(
        purchaseJoined.purchase,
        purchaseJoined.supplier,
        purchaseJoined.createdByName,
        settledAmount,
      ),
      payment: mapPaymentRow(paymentRow, accountRow.name, methodLabel, authorName),
      obligation: mapObligationRow(obligationRow, settledAmount),
      allocation: mapAllocationRow(allocationRow),
      ledgerEntry: mapLedgerEntryRow(ledgerRow, accountRow.name, accountRow.kind, authorName),
    };
  }
}

function assertCreatePurchaseReplayMatches(
  existing: CreatePurchaseResponse,
  body: CreatePurchaseBody,
  normalizedSeries: string,
): void {
  const sameDoc =
    existing.purchase.supplierId === body.supplierId &&
    existing.purchase.voucherType === body.voucherType &&
    existing.purchase.series === normalizedSeries &&
    existing.purchase.correlativo === body.correlativo;
  const sameMethod = existing.payment?.method === body.payment?.method;
  const samePaymentAmount =
    body.payment?.amount && existing.payment
      ? Money.fromString(existing.payment.amount).equals(Money.fromString(body.payment.amount))
      : true;

  if (!sameDoc || !sameMethod || !samePaymentAmount) {
    throw new ConflictException(
      'Ya existe otra compra o pago distinto registrado con la misma clave de idempotencia.',
    );
  }
}

function assertPayPurchaseReplayMatches(
  existing: PayPurchaseResponse,
  purchaseId: string,
  body: PayPurchaseBody,
): void {
  const samePurchase = existing.payment.purchaseId === purchaseId;
  const sameMethod = existing.payment.method === body.method;
  const sameAmount = body.amount
    ? Money.fromString(existing.payment.amount).equals(Money.fromString(body.amount))
    : true;

  if (!samePurchase || !sameMethod || !sameAmount) {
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
