import type {
  CreateCreditSaleBody,
  CreateCreditSaleResponse,
  LedgerEntry,
  ListObligationsQuery,
  ListObligationsResponse,
  ObligationListItem,
  ObligationPaymentSummary,
  Payment,
  PaymentAllocation,
  PaymentObligation,
  PayObligationBody,
  PayObligationResponse,
} from '@gestion-comercial/contract';
import {
  accounts,
  type CounterpartyRow,
  counterparties,
  ledgerEntries,
  legalThresholds,
  type OrganizationTx,
  type PaymentAllocationRow,
  type PaymentObligationRow,
  type PaymentRow,
  paymentAllocations,
  paymentMethodConfigs,
  paymentObligations,
  payments,
  purchases,
  sales,
  taxRates,
  user,
  voucherSeries,
  withOrganization,
} from '@gestion-comercial/db';
import {
  type AccountKind,
  assertValidCounterpartyDocument,
  businessDate,
  type CounterpartyDocumentType,
  type Currency,
  convertToPen,
  DEFAULT_IGV_RATE,
  deriveSaleAmounts,
  evaluateBankingLaw,
  formatVoucherId,
  getCompatibleAccountKinds,
  getEffectivePaymentMethodLabel,
  type LegalThresholdRuleInput,
  Money,
  nextCorrelativo,
  normalizeCounterpartyDocument,
  type ObligationKind,
  type ObligationStatus,
  type PaymentDirection,
  type PaymentKind,
  type PaymentMethod,
  type PaymentStatus,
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
import { and, asc, desc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { isPgUniqueViolation } from '../config/config.mappers.js';
import {
  PaymentMethodsConfigService,
  pickCompatibleAccount,
} from '../config/payment-methods.service.js';
import { DatabaseService } from '../db/database.service.js';
import { mapLedgerEntryRow } from '../ledger/ledger.service.js';
import { mapSaleRow } from '../sales/sales.service.js';

const DOC_SHORT_LABELS: Record<CounterpartyDocumentType, string> = {
  '1': 'DNI',
  '6': 'RUC',
  '4': 'CE',
  '7': 'Pasaporte',
  '0': 'Sin doc.',
};

function requireIdempotencyKey(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) {
    throw new BadRequestException({
      error: 'Idempotency-Key requerido',
      message: 'Falta el encabezado Idempotency-Key para proteger el abono contra duplicados.',
      errors: [{ path: 'idempotency-key', message: 'Encabezado obligatorio.' }],
    });
  }
  return trimmed;
}

function diffIsoDays(olderIso: string, newerIso: string): number {
  const [y1, m1, d1] = olderIso.split('-').map((n) => Number(n));
  const [y2, m2, d2] = newerIso.split('-').map((n) => Number(n));
  const t1 = Date.UTC(y1 ?? 2026, (m1 ?? 1) - 1, d1 ?? 1);
  const t2 = Date.UTC(y2 ?? 2026, (m2 ?? 1) - 1, d2 ?? 1);
  return Math.max(0, Math.round((t2 - t1) / 86_400_000));
}

function toPen(amount: Money, currency: Currency, exchangeRate: string | null): Money {
  if (currency === 'USD' && exchangeRate) {
    return convertToPen(amount, exchangeRate);
  }
  return amount;
}

function isPgTriggerException(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as { code?: unknown; cause?: { code?: unknown } };
  return err.code === 'P0001' || err.cause?.code === 'P0001';
}

function mapSimpleObligationRow(
  row: PaymentObligationRow,
  settledAmount: string,
): PaymentObligation {
  const expected = Money.fromString(row.expectedAmount);
  const settled = Money.fromString(settledAmount);
  const remaining = expected.sub(settled);
  return {
    id: row.id,
    organizationId: row.organizationId,
    kind: row.kind,
    saleId: row.saleId,
    purchaseId: row.purchaseId,
    dueDate: row.dueDate,
    expectedAmount: expected.toFixed(),
    settledAmount: settled.toFixed(),
    remainingAmount: (remaining.isPositive() ? remaining : Money.zero()).toFixed(),
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
  };
}

function mapPaymentRow(
  row: PaymentRow,
  accountName: string,
  methodLabel: string,
  createdByName: string,
): Payment {
  return {
    id: row.id,
    organizationId: row.organizationId,
    direction: row.direction as PaymentDirection,
    kind: row.kind as PaymentKind,
    saleId: row.saleId,
    purchaseId: row.purchaseId,
    accountId: row.accountId,
    accountName,
    method: row.method as PaymentMethod,
    methodLabel,
    referenceNumber: row.referenceNumber,
    amount: Money.fromString(row.amount).toFixed(),
    currency: (row.currency.trim() === 'USD' ? 'USD' : 'PEN') as Currency,
    exchangeRate: row.exchangeRate ? parseExchangeRate(row.exchangeRate) : null,
    paymentDate: row.paymentDate,
    status: row.status as PaymentStatus,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    createdByName,
  };
}

function mapAllocationRow(row: PaymentAllocationRow): PaymentAllocation {
  return {
    id: row.id,
    organizationId: row.organizationId,
    paymentId: row.paymentId,
    obligationId: row.obligationId,
    allocatedAmount: Money.fromString(row.allocatedAmount).toFixed(),
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class ObligationsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(PaymentMethodsConfigService)
    private readonly paymentMethodsConfig: PaymentMethodsConfigService,
  ) {}

  async createCreditSale(
    tenant: TenantContext,
    body: CreateCreditSaleBody,
  ): Promise<CreateCreditSaleResponse> {
    const today = businessDate();

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant.organizationId}, 4004))`,
      );

      const customer = await this.resolveIdentifiedCustomer(tx, tenant, body);
      const igvRate = await this.resolveIgvRateForDate(tx, today);

      const derived = deriveSaleAmounts({
        amount: body.amount,
        includesIgv: body.includesIgv,
        igvRate,
      });

      const normalizedExchangeRate =
        body.currency === 'USD' && body.exchangeRate ? parseExchangeRate(body.exchangeRate) : null;

      const voucherType = body.voucherType ?? (customer.documentType === '6' ? '01' : '03');
      if (voucherType === '01' && customer.documentType !== '6') {
        throw new BadRequestException({
          error: 'RUC requerido para factura',
          message: 'Para emitir una factura al Fiado el cliente debe tener RUC.',
          errors: [{ path: 'voucherType', message: 'Una factura requiere RUC.' }],
        });
      }

      const [seriesRow] = await tx
        .select()
        .from(voucherSeries)
        .where(
          and(
            eq(voucherSeries.organizationId, tenant.organizationId),
            eq(voucherSeries.voucherType, voucherType),
            eq(voucherSeries.numberingMode, 'auto'),
            isNull(voucherSeries.validTo),
          ),
        )
        .orderBy(desc(voucherSeries.isDefault), desc(voucherSeries.validFrom))
        .for('update')
        .limit(1);

      if (!seriesRow) {
        const docLabel = voucherType === '01' ? 'facturas' : 'boletas';
        throw new ConflictException(
          `Te falta configurar una serie automática activa para ${docLabel} en Configuración → Comprobantes.`,
        );
      }

      const assignedSeries = seriesRow.series.trim();
      const assignedCorrelativo = nextCorrelativo(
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

      const nextInternalNumber = await this.nextSaleInternalNumber(tx, tenant.organizationId);

      const [createdSale] = await tx
        .insert(sales)
        .values({
          organizationId: tenant.organizationId,
          internalNumber: nextInternalNumber,
          voucherType,
          series: assignedSeries,
          correlativo: assignedCorrelativo,
          issueDate: today,
          counterpartyId: customer.id,
          currency: body.currency,
          exchangeRate: normalizedExchangeRate,
          subtotal: derived.subtotal,
          discountAmount: derived.discountAmount,
          igvRate: derived.igvRate,
          igvAmount: derived.igvAmount,
          otherTaxesAmount: derived.otherTaxesAmount,
          total: derived.total,
          status: 'confirmed',
          notes: body.note?.trim() || null,
          origin: 'this_system',
          sunatStatus: 'not_applicable',
          createdBy: tenant.userId,
        })
        .returning();

      if (!createdSale) {
        throw new Error('Failed to insert credit sale row');
      }

      const createdObligations: PaymentObligation[] = [];
      for (const item of body.installments) {
        const expectedAmount = Money.fromString(item.amount).toFixed();
        const [insertedOb] = await tx
          .insert(paymentObligations)
          .values({
            organizationId: tenant.organizationId,
            kind: 'receivable',
            saleId: createdSale.id,
            purchaseId: null,
            dueDate: item.dueDate,
            expectedAmount,
            status: 'pending',
            createdBy: tenant.userId,
          })
          .returning();

        if (!insertedOb) {
          throw new Error('Failed to insert credit installment obligation');
        }
        createdObligations.push(mapSimpleObligationRow(insertedOb, '0.00'));
      }

      return {
        sale: mapSaleRow(createdSale, customer, tenant.userName),
        obligations: createdObligations,
      };
    });
  }

  async listObligations(
    tenant: TenantContext,
    query: ListObligationsQuery,
  ): Promise<ListObligationsResponse> {
    if (query.kind === 'payable' && !tenant.ability.can('read', 'Purchase')) {
      throw new ForbiddenException('Tu perfil no tiene permiso para consultar Por pagar.');
    }

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const now = new Date();
      const asOf = now.toISOString();
      const today = businessDate(now);

      const obligationRows = await tx
        .select()
        .from(paymentObligations)
        .where(
          and(
            eq(paymentObligations.organizationId, tenant.organizationId),
            eq(paymentObligations.kind, query.kind),
          ),
        )
        .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id));

      if (obligationRows.length === 0) {
        return {
          asOf,
          businessDate: today,
          summary: {
            pendingTotalPen: '0.00',
            pendingCount: 0,
            overdueTotalPen: '0.00',
            overdueCount: 0,
          },
          items: [],
          nextCursor: null,
        };
      }

      const hydrated = await this.hydrateObligationListItems(
        tx,
        tenant.organizationId,
        obligationRows,
        today,
      );

      // Role & voided filter
      const visibleItems = hydrated.filter((entry) => {
        if (entry.docStatus === 'voided') {
          return false;
        }
        if (query.kind === 'receivable' && tenant.role === 'seller') {
          return entry.docCreatedBy === tenant.userId;
        }
        return true;
      });

      // Compute org summary over all non-voided visible items of this kind
      let pendingTotalPen = Money.zero();
      let pendingCount = 0;
      let overdueTotalPen = Money.zero();
      let overdueCount = 0;

      for (const entry of visibleItems) {
        const remPen = Money.fromString(entry.item.remainingPen);
        if (entry.item.status !== 'settled' && remPen.isPositive()) {
          pendingCount += 1;
          pendingTotalPen = pendingTotalPen.add(remPen);
          if (entry.item.isOverdue) {
            overdueCount += 1;
            overdueTotalPen = overdueTotalPen.add(remPen);
          }
        }
      }

      const normalizedSearch = query.q?.trim().toLowerCase() ?? '';
      let filtered = visibleItems.map((entry) => entry.item);

      if (query.status) {
        filtered = filtered.filter((item) => item.status === query.status);
      }
      if (query.overdueOnly) {
        filtered = filtered.filter((item) => item.isOverdue);
      }
      if (query.counterpartyId) {
        filtered = filtered.filter((item) => item.counterpartyId === query.counterpartyId);
      }
      if (normalizedSearch) {
        filtered = filtered.filter(
          (item) =>
            item.counterpartyName.toLowerCase().includes(normalizedSearch) ||
            (item.counterpartyDocument?.toLowerCase().includes(normalizedSearch) ?? false) ||
            item.voucherNumber.toLowerCase().includes(normalizedSearch),
        );
      }

      if (query.cursor) {
        const sep = query.cursor.lastIndexOf('|');
        if (sep > 0) {
          const cursorDate = query.cursor.slice(0, sep);
          const cursorId = query.cursor.slice(sep + 1);
          filtered = filtered.filter(
            (item) =>
              item.dueDate > cursorDate || (item.dueDate === cursorDate && item.id > cursorId),
          );
        }
      }

      const limit = query.limit ?? 25;
      const hasMore = filtered.length > limit;
      const sliced = hasMore ? filtered.slice(0, limit) : filtered;
      const last = sliced[sliced.length - 1];
      const nextCursor = hasMore && last ? `${last.dueDate}|${last.id}` : null;

      return {
        asOf,
        businessDate: today,
        summary: {
          pendingTotalPen: pendingTotalPen.toFixed(),
          pendingCount,
          overdueTotalPen: overdueTotalPen.toFixed(),
          overdueCount,
        },
        items: sliced,
        nextCursor,
      };
    });
  }

  async payObligation(
    tenant: TenantContext,
    obligationId: string,
    rawIdempotencyKey: string | undefined,
    body: PayObligationBody,
  ): Promise<PayObligationResponse> {
    const idempotencyKey = requireIdempotencyKey(rawIdempotencyKey);
    const today = businessDate();

    const firstPartKey = body.parts.length === 1 ? idempotencyKey : `${idempotencyKey}:part:0`;

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant.organizationId}, 4004))`,
        );

        await this.paymentMethodsConfig.ensureDefaults(tx, tenant.organizationId);

        const existingReplay = await this.findSplitReplayByIdempotencyKey(
          tx,
          tenant.organizationId,
          idempotencyKey,
          obligationId,
          today,
        );
        if (existingReplay) {
          assertSplitReplayMatches(existingReplay, body);
          return existingReplay;
        }

        const [obligationRow] = await tx
          .select()
          .from(paymentObligations)
          .where(
            and(
              eq(paymentObligations.id, obligationId),
              eq(paymentObligations.organizationId, tenant.organizationId),
            ),
          )
          .for('update')
          .limit(1);

        if (!obligationRow) {
          throw new NotFoundException('No encontramos la cuota indicada.');
        }

        const isPayable = obligationRow.kind === 'payable';
        if (isPayable && !tenant.ability.can('create', 'OutgoingPayment')) {
          throw new ForbiddenException('Tu perfil no tiene permiso para pagar cuentas de compras.');
        }

        let parentDocCurrency: Currency = 'PEN';
        let parentDocExchangeRate: string | null = null;
        let parentDocTotal = obligationRow.expectedAmount;
        let parentIssueDate = today;
        let voucherLabel = '';

        if (obligationRow.saleId) {
          const [saleRow] = await tx
            .select()
            .from(sales)
            .where(
              and(
                eq(sales.id, obligationRow.saleId),
                eq(sales.organizationId, tenant.organizationId),
              ),
            )
            .for('update')
            .limit(1);

          if (!saleRow) {
            throw new NotFoundException('No encontramos la venta asociada a esta cuota.');
          }
          if (tenant.role === 'seller' && saleRow.createdBy !== tenant.userId) {
            throw new ForbiddenException('Solo puedes registrar cobros sobre tus propias ventas.');
          }
          if (saleRow.status !== 'confirmed') {
            throw new ConflictException(
              'Solo puedes cobrar cuotas de ventas confirmadas que no estén anuladas.',
            );
          }

          parentDocCurrency = saleRow.currency.trim() === 'USD' ? 'USD' : 'PEN';
          parentDocExchangeRate = saleRow.exchangeRate;
          parentDocTotal = saleRow.total;
          parentIssueDate = saleRow.issueDate;
          voucherLabel =
            saleRow.series && saleRow.correlativo !== null
              ? formatVoucherId(saleRow.series.trim(), saleRow.correlativo)
              : `#${saleRow.internalNumber}`;
        } else if (obligationRow.purchaseId) {
          const [purchaseRow] = await tx
            .select()
            .from(purchases)
            .where(
              and(
                eq(purchases.id, obligationRow.purchaseId),
                eq(purchases.organizationId, tenant.organizationId),
              ),
            )
            .for('update')
            .limit(1);

          if (!purchaseRow) {
            throw new NotFoundException('No encontramos la compra asociada a esta cuota.');
          }
          if (purchaseRow.status !== 'confirmed') {
            throw new ConflictException(
              'Solo puedes pagar cuotas de compras registradas que no estén anuladas.',
            );
          }

          parentDocCurrency = purchaseRow.currency.trim() === 'USD' ? 'USD' : 'PEN';
          parentDocExchangeRate = purchaseRow.exchangeRate;
          parentDocTotal = purchaseRow.total;
          parentIssueDate = purchaseRow.issueDate;
          voucherLabel = formatVoucherId(purchaseRow.series.trim(), purchaseRow.correlativo);
        } else {
          throw new ConflictException('Esta cuota no está vinculada a ningún documento.');
        }

        const priorSettled = await this.sumSettledAllocationsForObligation(tx, obligationRow.id);
        const expectedMoney = Money.fromString(obligationRow.expectedAmount);
        const priorSettledMoney = Money.fromString(priorSettled);
        const remainingMoney = expectedMoney.sub(priorSettledMoney);

        if (!remainingMoney.isPositive()) {
          throw new ConflictException(
            isPayable
              ? 'Esta cuota ya está pagada por completo.'
              : 'Esta cuota ya está cobrada por completo.',
          );
        }

        let requestedTotal = Money.zero();
        for (const part of body.parts) {
          requestedTotal = requestedTotal.add(Money.fromString(part.amount));
        }

        if (requestedTotal.gt(remainingMoney)) {
          throw new ConflictException(
            `El total del abono (${requestedTotal.toFixed()}) supera el saldo pendiente (${remainingMoney.toFixed()}) de esta cuota.`,
          );
        }

        const methodConfigRows = await tx
          .select()
          .from(paymentMethodConfigs)
          .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId));
        const methodConfigMap = new Map(methodConfigRows.map((cfg) => [cfg.method, cfg]));
        const thresholds = await this.loadActiveThresholds(tx, parentIssueDate);

        const createdPayments: Payment[] = [];
        const createdAllocations: PaymentAllocation[] = [];
        const createdLedgerEntries: LedgerEntry[] = [];

        for (let idx = 0; idx < body.parts.length; idx += 1) {
          const part = body.parts[idx];
          if (!part) continue;

          if (part.method === '013') {
            throw new BadRequestException(
              'Elige una forma de pago real (Efectivo, Yape, Plin, tarjeta o banco).',
            );
          }

          const methodCfg = methodConfigMap.get(part.method);
          if (!methodCfg?.isEnabled || methodCfg.method === '013') {
            throw new BadRequestException(
              'Una de las formas de pago elegidas no está habilitada en Configuración.',
            );
          }

          const refNumber = part.referenceNumber?.trim() || null;
          if (methodCfg.requiresReference && !refNumber) {
            throw new BadRequestException({
              error: 'Número de operación requerido',
              message: `Ingresa el número de operación para ${getEffectivePaymentMethodLabel(part.method, methodCfg.labelOverride)}.`,
              errors: [{ path: `parts.${idx}.referenceNumber`, message: 'Campo obligatorio.' }],
            });
          }

          const bankingCheck = evaluateBankingLaw({
            amount: parentDocTotal,
            currency: parentDocCurrency,
            method: part.method,
            thresholds,
            issueDate: parentIssueDate,
          });
          if (!bankingCheck.isMethodAllowed) {
            const prefix = parentDocCurrency === 'USD' ? 'US$' : 'S/';
            throw new BadRequestException({
              error: 'Bancarización obligatoria',
              message: `Como este documento es desde ${prefix} ${bankingCheck.thresholdAmount}, todo abono debe usar banco, Yape, Plin o tarjeta.`,
              errors: [{ path: `parts.${idx}.method`, message: 'Usa un medio bancarizado.' }],
            });
          }

          const account = await this.resolveTargetAccount(
            tx,
            tenant.organizationId,
            part.method,
            parentDocCurrency,
            part.accountId,
          );

          if (isPayable && tenant.role === 'cashier' && account.kind !== 'cash_box') {
            throw new ForbiddenException(
              'Por tu perfil de Cajero, solo puedes registrar pagos de salida desde cajas físicas.',
            );
          }

          const partKey =
            body.parts.length === 1 ? idempotencyKey : `${idempotencyKey}:part:${idx}`;
          const normalizedPartAmount = Money.fromString(part.amount).toFixed();
          const partNote = part.note?.trim() || body.note?.trim() || null;

          const [insertedPayment] = await tx
            .insert(payments)
            .values({
              organizationId: tenant.organizationId,
              direction: isPayable ? 'out' : 'in',
              kind: isPayable ? 'purchase' : 'sale',
              saleId: obligationRow.saleId,
              purchaseId: obligationRow.purchaseId,
              accountId: account.id,
              method: part.method,
              referenceNumber: refNumber,
              amount: normalizedPartAmount,
              currency: parentDocCurrency,
              exchangeRate: parentDocExchangeRate,
              paymentDate: today,
              status: 'settled',
              idempotencyKey: partKey,
              note: partNote,
              createdBy: tenant.userId,
            })
            .returning();

          if (!insertedPayment) {
            throw new Error('Failed to insert obligation payment');
          }

          const [insertedAllocation] = await tx
            .insert(paymentAllocations)
            .values({
              organizationId: tenant.organizationId,
              paymentId: insertedPayment.id,
              obligationId: obligationRow.id,
              allocatedAmount: normalizedPartAmount,
            })
            .returning();

          if (!insertedAllocation) {
            throw new Error('Failed to insert obligation allocation');
          }

          const occurredAt = new Date();
          const baseLedgerNote = isPayable
            ? `Pago cuota compra ${voucherLabel}`
            : `Abono cuota venta ${voucherLabel}`;

          const [insertedLedger] = await tx
            .insert(ledgerEntries)
            .values({
              organizationId: tenant.organizationId,
              accountId: account.id,
              direction: isPayable ? 'out' : 'in',
              amount: normalizedPartAmount,
              currency: parentDocCurrency,
              occurredAt,
              businessDate: sql`(${occurredAt.toISOString()}::timestamptz AT TIME ZONE 'America/Lima')::date`,
              sourceType: 'payment',
              sourcePaymentId: insertedPayment.id,
              sourceCashSessionId: null,
              sourceAdjustmentId: null,
              idempotencyKey: `payment:${partKey}`,
              note: partNote ? `${baseLedgerNote} · ${partNote}` : baseLedgerNote,
              createdBy: tenant.userId,
            })
            .returning();

          if (!insertedLedger) {
            throw new Error('Failed to insert ledger entry for obligation payment');
          }

          const methodLabel = getEffectivePaymentMethodLabel(part.method, methodCfg.labelOverride);
          createdPayments.push(
            mapPaymentRow(insertedPayment, account.name, methodLabel, tenant.userName),
          );
          createdAllocations.push(mapAllocationRow(insertedAllocation));
          createdLedgerEntries.push(
            mapLedgerEntryRow(insertedLedger, account.name, account.kind, tenant.userName),
          );
        }

        const newSettledMoney = priorSettledMoney.add(requestedTotal);
        const nextStatus: ObligationStatus = newSettledMoney.gte(expectedMoney)
          ? 'settled'
          : 'partial';

        const [updatedObRow] = await tx
          .update(paymentObligations)
          .set({ status: nextStatus })
          .where(eq(paymentObligations.id, obligationRow.id))
          .returning();

        if (!updatedObRow) {
          throw new Error('Failed to update payment obligation status');
        }

        const hydratedAfter = await this.hydrateObligationListItems(
          tx,
          tenant.organizationId,
          [updatedObRow],
          today,
        );
        const hydratedItem = hydratedAfter[0]?.item;
        if (!hydratedItem) {
          throw new Error('Failed to hydrate updated obligation');
        }

        return {
          obligation: hydratedItem,
          payments: createdPayments,
          allocations: createdAllocations,
          ledgerEntries: createdLedgerEntries,
        };
      });
    } catch (error) {
      if (isPgTriggerException(error)) {
        throw new ConflictException(
          'El abono supera el saldo pendiente de esta cuota debido a otro movimiento simultáneo.',
        );
      }
      if (isPgUniqueViolation(error)) {
        const replayed = await withOrganization(
          this.database.db,
          tenant.organizationId,
          async (tx) =>
            this.findSplitReplayByIdempotencyKey(
              tx,
              tenant.organizationId,
              idempotencyKey,
              obligationId,
              today,
              firstPartKey,
            ),
        );
        if (replayed) {
          assertSplitReplayMatches(replayed, body);
          return replayed;
        }
      }
      throw error;
    }
  }

  private async resolveIdentifiedCustomer(
    tx: OrganizationTx,
    tenant: TenantContext,
    body: CreateCreditSaleBody,
  ): Promise<CounterpartyRow> {
    if (body.counterpartyId) {
      const [existing] = await tx
        .select()
        .from(counterparties)
        .where(
          and(
            eq(counterparties.id, body.counterpartyId),
            eq(counterparties.organizationId, tenant.organizationId),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new NotFoundException('No encontramos el cliente seleccionado.');
      }
      if (existing.documentType === '0') {
        throw new BadRequestException({
          error: 'Cliente requerido para Fiado',
          message: 'Para vender al Fiado necesitas elegir o registrar un cliente con DNI o RUC.',
          errors: [{ path: 'counterpartyId', message: 'No puedes fiar a «Sin identificar».' }],
        });
      }
      if (!existing.isCustomer || !existing.isActive) {
        const [reactivated] = await tx
          .update(counterparties)
          .set({
            isCustomer: true,
            isActive: true,
            updatedAt: new Date(),
            updatedBy: tenant.userId,
          })
          .where(eq(counterparties.id, existing.id))
          .returning();
        if (reactivated) return reactivated;
      }
      return existing;
    }

    if (body.customer) {
      const normalizedDoc = assertValidCounterpartyDocument(
        body.customer.documentType,
        body.customer.documentNumber,
      );
      const [existing] = await tx
        .select()
        .from(counterparties)
        .where(
          and(
            eq(counterparties.organizationId, tenant.organizationId),
            eq(counterparties.documentType, body.customer.documentType),
            eq(counterparties.documentNumber, normalizedDoc),
          ),
        )
        .limit(1);

      if (existing) {
        if (!existing.isCustomer || !existing.isActive) {
          const [updated] = await tx
            .update(counterparties)
            .set({
              isCustomer: true,
              isActive: true,
              updatedAt: new Date(),
              updatedBy: tenant.userId,
            })
            .where(eq(counterparties.id, existing.id))
            .returning();
          if (updated) return updated;
        }
        return existing;
      }

      const [created] = await tx
        .insert(counterparties)
        .values({
          organizationId: tenant.organizationId,
          isCustomer: true,
          isSupplier: false,
          documentType: body.customer.documentType,
          documentNumber: normalizeCounterpartyDocument(body.customer.documentType, normalizedDoc),
          legalName: body.customer.legalName.trim(),
          tradeName: body.customer.tradeName?.trim() || null,
          phone: body.customer.phone?.trim() || null,
          paymentTermsDays: 0,
          isActive: true,
          createdBy: tenant.userId,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to create credit customer');
      }
      return created;
    }

    throw new BadRequestException(
      'Para vender al Fiado debes seleccionar o registrar un cliente identificado.',
    );
  }

  private async resolveTargetAccount(
    tx: OrganizationTx,
    organizationId: string,
    method: PaymentMethod,
    currency: Currency,
    explicitAccountId?: string,
  ) {
    const allowedKinds = getCompatibleAccountKinds(method);

    if (explicitAccountId) {
      const [explicit] = await tx
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, explicitAccountId), eq(accounts.organizationId, organizationId)))
        .limit(1);

      if (!explicit) {
        throw new NotFoundException('No encontramos la cuenta seleccionada.');
      }
      if (!explicit.isActive) {
        throw new ConflictException('La cuenta seleccionada está desactivada.');
      }
      if (explicit.currency.trim() !== currency) {
        throw new BadRequestException(
          `La cuenta elegida está en ${explicit.currency.trim()} y el documento es en ${currency}.`,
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
      .where(and(eq(accounts.organizationId, organizationId), eq(accounts.isActive, true)))
      .orderBy(asc(accounts.name));

    const currencyAccounts = orgAccounts.filter((acc) => acc.currency.trim() === currency);
    const chosen = pickCompatibleAccount(method, currencyAccounts);

    if (!chosen) {
      if (allowedKinds.includes('cash_box')) {
        throw new ConflictException(
          `Te falta crear tu caja en ${currency} para operar en efectivo.`,
        );
      }
      throw new ConflictException(
        `Te falta crear una cuenta compatible en ${currency} (billetera Yape/Plin o banco) en Cajas y bancos.`,
      );
    }

    return chosen;
  }

  private async hydrateObligationListItems(
    tx: OrganizationTx,
    organizationId: string,
    obligationRows: PaymentObligationRow[],
    today: string,
  ): Promise<
    Array<{
      item: ObligationListItem;
      docStatus: 'draft' | 'confirmed' | 'voided';
      docCreatedBy: string | null;
    }>
  > {
    if (obligationRows.length === 0) {
      return [];
    }

    const saleIds = [
      ...new Set(
        obligationRows.map((row) => row.saleId).filter((value): value is string => value !== null),
      ),
    ];
    const purchaseIds = [
      ...new Set(
        obligationRows
          .map((row) => row.purchaseId)
          .filter((value): value is string => value !== null),
      ),
    ];
    const obligationIds = obligationRows.map((row) => row.id);

    const saleRows =
      saleIds.length > 0 ? await tx.select().from(sales).where(inArray(sales.id, saleIds)) : [];
    const purchaseRows =
      purchaseIds.length > 0
        ? await tx.select().from(purchases).where(inArray(purchases.id, purchaseIds))
        : [];

    // Also load sibling obligations for these documents so installmentNumber / totalInstallments is accurate even when filtering
    const siblingConditions = [];
    if (saleIds.length > 0) {
      siblingConditions.push(inArray(paymentObligations.saleId, saleIds));
    }
    if (purchaseIds.length > 0) {
      siblingConditions.push(inArray(paymentObligations.purchaseId, purchaseIds));
    }
    const siblingRows =
      siblingConditions.length > 0
        ? await tx
            .select({
              id: paymentObligations.id,
              saleId: paymentObligations.saleId,
              purchaseId: paymentObligations.purchaseId,
              dueDate: paymentObligations.dueDate,
            })
            .from(paymentObligations)
            .where(
              and(eq(paymentObligations.organizationId, organizationId), or(...siblingConditions)),
            )
            .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id))
        : [];

    const counterpartyIds = [
      ...new Set([
        ...saleRows.map((s) => s.counterpartyId).filter((v): v is string => v !== null),
        ...purchaseRows.map((p) => p.supplierId),
      ]),
    ];
    const counterpartyRows =
      counterpartyIds.length > 0
        ? await tx.select().from(counterparties).where(inArray(counterparties.id, counterpartyIds))
        : [];

    const allocationJoined = await tx
      .select({
        allocation: paymentAllocations,
        payment: payments,
        accountName: accounts.name,
        actorName: user.name,
      })
      .from(paymentAllocations)
      .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
      .innerJoin(accounts, eq(payments.accountId, accounts.id))
      .leftJoin(user, eq(payments.createdBy, user.id))
      .where(
        and(
          eq(paymentAllocations.organizationId, organizationId),
          inArray(paymentAllocations.obligationId, obligationIds),
        ),
      )
      .orderBy(asc(payments.createdAt), asc(paymentAllocations.id));

    const methodConfigs = await tx
      .select({
        method: paymentMethodConfigs.method,
        labelOverride: paymentMethodConfigs.labelOverride,
      })
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, organizationId));

    const saleMap = new Map(saleRows.map((row) => [row.id, row]));
    const purchaseMap = new Map(purchaseRows.map((row) => [row.id, row]));
    const counterpartyMap = new Map(counterpartyRows.map((row) => [row.id, row]));
    const methodOverrideMap = new Map(methodConfigs.map((row) => [row.method, row.labelOverride]));

    const installmentMetaMap = new Map<string, { index: number; total: number }>();
    const siblingsByDoc = new Map<string, string[]>();
    for (const sib of siblingRows) {
      const docKey = sib.saleId
        ? `sale:${sib.saleId}`
        : sib.purchaseId
          ? `purchase:${sib.purchaseId}`
          : '';
      if (!docKey) continue;
      const arr = siblingsByDoc.get(docKey) ?? [];
      arr.push(sib.id);
      siblingsByDoc.set(docKey, arr);
    }
    for (const ids of siblingsByDoc.values()) {
      for (let i = 0; i < ids.length; i += 1) {
        const id = ids[i];
        if (id) {
          installmentMetaMap.set(id, { index: i + 1, total: ids.length });
        }
      }
    }

    const allocsByObligation = new Map<string, ObligationPaymentSummary[]>();
    const settledSumByObligation = new Map<string, Money>();

    for (const row of allocationJoined) {
      const list = allocsByObligation.get(row.allocation.obligationId) ?? [];
      const methodLabel = getEffectivePaymentMethodLabel(
        row.payment.method as PaymentMethod,
        methodOverrideMap.get(row.payment.method) ?? null,
      );

      list.push({
        id: row.allocation.id,
        paymentId: row.payment.id,
        allocatedAmount: Money.fromString(row.allocation.allocatedAmount).toFixed(),
        paymentAmount: Money.fromString(row.payment.amount).toFixed(),
        method: row.payment.method as PaymentMethod,
        methodLabel,
        referenceNumber: row.payment.referenceNumber,
        accountName: row.accountName,
        paymentDate: row.payment.paymentDate,
        status: row.payment.status as PaymentStatus,
        createdAt: row.payment.createdAt.toISOString(),
        createdByName: row.actorName ?? 'Equipo del negocio',
      });
      allocsByObligation.set(row.allocation.obligationId, list);

      if (row.payment.status === 'settled') {
        const prev = settledSumByObligation.get(row.allocation.obligationId) ?? Money.zero();
        settledSumByObligation.set(
          row.allocation.obligationId,
          prev.add(Money.fromString(row.allocation.allocatedAmount)),
        );
      }
    }

    return obligationRows.map((row) => {
      const expectedMoney = Money.fromString(row.expectedAmount);
      const paidMoney = settledSumByObligation.get(row.id) ?? Money.zero();
      const rawRemaining = expectedMoney.sub(paidMoney);
      const remainingMoney = rawRemaining.isPositive() ? rawRemaining : Money.zero();

      const saleRow = row.saleId ? saleMap.get(row.saleId) : undefined;
      const purchaseRow = row.purchaseId ? purchaseMap.get(row.purchaseId) : undefined;

      const docStatus = saleRow?.status ?? purchaseRow?.status ?? 'confirmed';
      const docCreatedBy = saleRow?.createdBy ?? purchaseRow?.createdBy ?? null;
      const documentId = row.saleId ?? row.purchaseId ?? row.id;
      const documentHref = row.saleId ? `/ventas/${documentId}` : `/compras/${documentId}`;

      const voucherType = (saleRow?.voucherType ?? purchaseRow?.voucherType ?? '03') as VoucherType;
      let voucherNumber = 'Sin número';
      if (saleRow) {
        voucherNumber =
          saleRow.series && saleRow.correlativo !== null
            ? formatVoucherId(saleRow.series.trim(), saleRow.correlativo)
            : `#${saleRow.internalNumber}`;
      } else if (purchaseRow) {
        voucherNumber = formatVoucherId(purchaseRow.series.trim(), purchaseRow.correlativo);
      }

      const issueDate = saleRow?.issueDate ?? purchaseRow?.issueDate ?? row.dueDate;
      const currency: Currency =
        (saleRow?.currency ?? purchaseRow?.currency ?? 'PEN').trim() === 'USD' ? 'USD' : 'PEN';
      const exchangeRateRaw = saleRow?.exchangeRate ?? purchaseRow?.exchangeRate ?? null;
      const exchangeRate = exchangeRateRaw ? parseExchangeRate(exchangeRateRaw) : null;
      const documentTotal = Money.fromString(
        saleRow?.total ?? purchaseRow?.total ?? row.expectedAmount,
      ).toFixed();

      const cpId = saleRow?.counterpartyId ?? purchaseRow?.supplierId ?? null;
      const cp = cpId ? counterpartyMap.get(cpId) : undefined;
      const counterpartyName = cp
        ? cp.tradeName?.trim() || cp.legalName
        : row.kind === 'receivable'
          ? 'Cliente'
          : 'Proveedor';
      const counterpartyDocument =
        cp && cp.documentType !== '0'
          ? `${DOC_SHORT_LABELS[cp.documentType]} ${cp.documentNumber}`
          : null;

      const installmentMeta = installmentMetaMap.get(row.id) ?? { index: 1, total: 1 };
      const isOverdue =
        row.status !== 'settled' && remainingMoney.isPositive() && row.dueDate < today;
      const daysOverdue = isOverdue ? diffIsoDays(row.dueDate, today) : 0;
      const remainingPen = toPen(remainingMoney, currency, exchangeRate).toFixed();

      return {
        docStatus,
        docCreatedBy,
        item: {
          id: row.id,
          kind: row.kind as ObligationKind,
          status: row.status as ObligationStatus,
          dueDate: row.dueDate,
          isOverdue,
          daysOverdue,
          expectedAmount: expectedMoney.toFixed(),
          paidAmount: paidMoney.toFixed(),
          remainingAmount: remainingMoney.toFixed(),
          currency,
          exchangeRate,
          remainingPen,
          installmentNumber: installmentMeta.index,
          totalInstallments: installmentMeta.total,
          documentId,
          documentHref,
          voucherType,
          voucherNumber,
          issueDate,
          documentTotal,
          counterpartyId: cpId,
          counterpartyName,
          counterpartyDocument,
          allocations: allocsByObligation.get(row.id) ?? [],
        },
      };
    });
  }

  private async findSplitReplayByIdempotencyKey(
    tx: OrganizationTx,
    organizationId: string,
    idempotencyKey: string,
    expectedObligationId: string,
    today: string,
    overrideFirstKey?: string,
  ): Promise<PayObligationResponse | null> {
    const candidateKeys = overrideFirstKey
      ? [overrideFirstKey]
      : [idempotencyKey, `${idempotencyKey}:part:0`];

    const firstMatches = await tx
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.organizationId, organizationId),
          inArray(payments.idempotencyKey, candidateKeys),
        ),
      )
      .limit(1);

    const anchor = firstMatches[0];
    if (!anchor) {
      return null;
    }

    const matchingPayments = await tx
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.organizationId, organizationId),
          or(
            eq(payments.idempotencyKey, idempotencyKey),
            sql`${payments.idempotencyKey} LIKE ${`${idempotencyKey}:part:%`}`,
          ),
        ),
      )
      .orderBy(asc(payments.createdAt), asc(payments.idempotencyKey));

    const paymentIds = matchingPayments.map((p) => p.id);
    const allocRows = await tx
      .select()
      .from(paymentAllocations)
      .where(
        and(
          eq(paymentAllocations.organizationId, organizationId),
          inArray(paymentAllocations.paymentId, paymentIds),
        ),
      );

    if (allocRows.some((alloc) => alloc.obligationId !== expectedObligationId)) {
      throw new ConflictException('La clave de idempotencia ya fue usada para abonar otra cuota.');
    }

    const [obligationRow] = await tx
      .select()
      .from(paymentObligations)
      .where(eq(paymentObligations.id, expectedObligationId))
      .limit(1);

    if (!obligationRow) {
      throw new NotFoundException('No encontramos la cuota asociada al abono.');
    }

    const ledgerRows = await tx
      .select()
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.organizationId, organizationId),
          inArray(ledgerEntries.sourcePaymentId, paymentIds),
        ),
      );

    const accountIds = [...new Set(matchingPayments.map((p) => p.accountId))];
    const accountRows =
      accountIds.length > 0
        ? await tx.select().from(accounts).where(inArray(accounts.id, accountIds))
        : [];
    const accountMap = new Map(accountRows.map((a) => [a.id, a]));

    const methodConfigs = await tx
      .select()
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, organizationId));
    const methodOverrideMap = new Map(methodConfigs.map((c) => [c.method, c.labelOverride]));

    const actorIds = [...new Set(matchingPayments.map((p) => p.createdBy))];
    const actorRows =
      actorIds.length > 0
        ? await tx
            .select({ id: user.id, name: user.name })
            .from(user)
            .where(inArray(user.id, actorIds))
        : [];
    const actorMap = new Map(actorRows.map((u) => [u.id, u.name]));

    const hydrated = await this.hydrateObligationListItems(
      tx,
      organizationId,
      [obligationRow],
      today,
    );
    const hydratedItem = hydrated[0]?.item;
    if (!hydratedItem) {
      throw new NotFoundException('No encontramos la cuota asociada al abono.');
    }

    return {
      obligation: hydratedItem,
      payments: matchingPayments.map((p) =>
        mapPaymentRow(
          p,
          accountMap.get(p.accountId)?.name ?? 'Cuenta',
          getEffectivePaymentMethodLabel(
            p.method as PaymentMethod,
            methodOverrideMap.get(p.method) ?? null,
          ),
          actorMap.get(p.createdBy) ?? 'Usuario',
        ),
      ),
      allocations: allocRows.map(mapAllocationRow),
      ledgerEntries: ledgerRows.map((l) =>
        mapLedgerEntryRow(
          l,
          accountMap.get(l.accountId)?.name ?? 'Cuenta',
          (accountMap.get(l.accountId)?.kind ?? 'cash_box') as AccountKind,
          actorMap.get(l.createdBy) ?? 'Usuario',
        ),
      ),
    };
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

  private async resolveIgvRateForDate(tx: OrganizationTx, issueDate: string): Promise<string> {
    const [rateRow] = await tx
      .select({ rate: taxRates.rate })
      .from(taxRates)
      .where(
        and(
          eq(taxRates.kind, 'igv'),
          lte(taxRates.validFrom, issueDate),
          or(isNull(taxRates.validTo), sql`${taxRates.validTo} >= ${issueDate}`),
        ),
      )
      .orderBy(desc(taxRates.validFrom))
      .limit(1);

    return rateRow?.rate ?? DEFAULT_IGV_RATE;
  }

  private async loadActiveThresholds(
    tx: OrganizationTx,
    issueDate: string,
  ): Promise<LegalThresholdRuleInput[]> {
    const rows = await tx
      .select()
      .from(legalThresholds)
      .where(
        and(
          lte(legalThresholds.validFrom, issueDate),
          or(isNull(legalThresholds.validTo), sql`${legalThresholds.validTo} >= ${issueDate}`),
        ),
      );

    return rows.map((row) => ({
      kind: row.kind,
      amount: row.amount,
      currency: row.currency as Currency,
      validFrom: row.validFrom,
      validTo: row.validTo,
      legalReference: row.legalReference,
    }));
  }

  private async nextSaleInternalNumber(
    tx: OrganizationTx,
    organizationId: string,
  ): Promise<number> {
    const [row] = await tx
      .select({
        nextNum: sql<number>`COALESCE(MAX(${sales.internalNumber}), 0) + 1`,
      })
      .from(sales)
      .where(eq(sales.organizationId, organizationId));

    return Number(row?.nextNum ?? 1);
  }
}

function assertSplitReplayMatches(existing: PayObligationResponse, body: PayObligationBody) {
  if (existing.payments.length !== body.parts.length) {
    throw new ConflictException('Esta clave de idempotencia ya fue usada para un abono distinto.');
  }
  for (let i = 0; i < body.parts.length; i += 1) {
    const expectedPart = body.parts[i];
    const existingPayment = existing.payments[i];
    if (!expectedPart || !existingPayment) {
      throw new ConflictException(
        'Esta clave de idempotencia ya fue usada para un abono distinto.',
      );
    }
    const normalizedExpectedAmount = Money.fromString(expectedPart.amount).toFixed();
    if (
      existingPayment.method !== expectedPart.method ||
      existingPayment.amount !== normalizedExpectedAmount
    ) {
      throw new ConflictException(
        'Esta clave de idempotencia ya fue usada para un abono con otro monto o medio de pago.',
      );
    }
  }
}
