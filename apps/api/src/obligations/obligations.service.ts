import { randomUUID } from 'node:crypto';
import type {
  BatchPayObligationsBody,
  BatchPayObligationsResponse,
  LedgerEntry,
  ListObligationsQuery,
  ListObligationsResponse,
  ObligationListItem,
  ObligationPaymentSummary,
  Payment,
  PaymentAllocation,
  PaymentReceiptAllocationSnapshot,
  PaymentReceiptPartSnapshot,
  PayObligationBody,
  PayObligationResponse,
} from '@gestion-comercial/contract';
import {
  accounts,
  counterparties,
  ledgerEntries,
  legalThresholds,
  type OrganizationTx,
  type PaymentObligationRow,
  paymentAllocations,
  paymentMethodConfigs,
  paymentObligations,
  payments,
  purchases,
  sales,
  user,
  withOrganization,
} from '@gestion-comercial/db';
import {
  type AccountKind,
  businessDate,
  type CounterpartyDocumentType,
  type Currency,
  calculateCashChange,
  convertToPen,
  distributePartsAcrossAllocations,
  evaluateBankingLaw,
  formatVoucherId,
  getCompatibleAccountKinds,
  getEffectivePaymentMethodLabel,
  type LegalThresholdRuleInput,
  Money,
  type ObligationKind,
  type ObligationStatus,
  type PaymentMethod,
  type PaymentStatus,
  parseExchangeRate,
  previewFifoAllocations,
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
import { and, asc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { isPgUniqueViolation } from '../config/config.mappers.js';
import {
  PaymentMethodsConfigService,
  pickCompatibleAccount,
} from '../config/payment-methods.service.js';
import { DatabaseService } from '../db/database.service.js';
import { mapLedgerEntryRow } from '../ledger/ledger.service.js';
import { PaymentReceiptsService } from '../payment-receipts/payment-receipts.service.js';
import { mapAllocationRow, mapObligationRow, mapPaymentRow } from '../payments/payments.service.js';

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

@Injectable()
export class ObligationsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(PaymentMethodsConfigService)
    private readonly paymentMethodsConfig: PaymentMethodsConfigService,
    @Inject(PaymentReceiptsService)
    private readonly paymentReceiptsService: PaymentReceiptsService,
  ) {}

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
          totalCount: 0,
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

      if (query.openOnly) {
        filtered = filtered.filter((item) => item.status !== 'settled');
      }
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

      const sortMul = query.sortDir === 'desc' ? -1 : 1;
      const sortBy = query.sortBy ?? 'dueDate';
      filtered.sort((a, b) => {
        let cmp = 0;
        switch (sortBy) {
          case 'counterpartyName':
            cmp = a.counterpartyName.localeCompare(b.counterpartyName, 'es');
            break;
          case 'remainingAmount': {
            const am = Money.fromString(a.remainingAmount);
            const bm = Money.fromString(b.remainingAmount);
            cmp = am.lt(bm) ? -1 : am.gt(bm) ? 1 : 0;
            break;
          }
          case 'expectedAmount': {
            const am = Money.fromString(a.expectedAmount);
            const bm = Money.fromString(b.expectedAmount);
            cmp = am.lt(bm) ? -1 : am.gt(bm) ? 1 : 0;
            break;
          }
          case 'status':
            cmp = a.status.localeCompare(b.status);
            break;
          case 'dueDate':
          default:
            cmp = a.dueDate.localeCompare(b.dueDate);
            break;
        }
        if (cmp !== 0) return cmp * sortMul;
        const dateCmp = a.dueDate.localeCompare(b.dueDate);
        if (dateCmp !== 0) return dateCmp;
        return a.id.localeCompare(b.id);
      });

      const totalCount = filtered.length;
      const limit = query.limit ?? 25;
      const pageNum = query.page;

      let sliced: typeof filtered;
      let hasMore: boolean;

      if (pageNum !== undefined) {
        const offset = (pageNum - 1) * limit;
        sliced = filtered.slice(offset, offset + limit);
        hasMore = offset + sliced.length < totalCount;
      } else {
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
        hasMore = filtered.length > limit;
        sliced = hasMore ? filtered.slice(0, limit) : filtered;
      }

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
        totalCount,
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
        let parentVoucherType: VoucherType | null = null;
        let parentCounterpartyId: string | null = null;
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
          parentVoucherType = saleRow.voucherType;
          parentCounterpartyId = saleRow.counterpartyId;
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
          parentVoucherType = purchaseRow.voucherType;
          parentCounterpartyId = purchaseRow.supplierId;
          voucherLabel = formatVoucherId(purchaseRow.series.trim(), purchaseRow.correlativo);
        } else {
          throw new ConflictException('Esta cuota no está vinculada a ningún documento.');
        }

        const paymentDate = body.paymentDate ?? today;
        if (paymentDate > today) {
          throw new BadRequestException({
            error: 'Fecha inválida',
            message: `La fecha del abono (${paymentDate}) no puede ser posterior a hoy (${today}).`,
            errors: [{ path: 'paymentDate', message: 'La fecha no puede ser futura.' }],
          });
        }
        if (paymentDate < parentIssueDate) {
          throw new BadRequestException({
            error: 'Fecha inválida',
            message: `La fecha del abono (${paymentDate}) no puede ser anterior a la emisión del documento (${parentIssueDate}).`,
            errors: [
              { path: 'paymentDate', message: 'La fecha no puede ser anterior a la emisión.' },
            ],
          });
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

        const preparedParts: Array<{
          paymentId: string;
          partKey: string;
          method: PaymentMethod;
          methodLabel: string;
          referenceNumber: string | null;
          normalizedPartAmount: string;
          partNote: string | null;
          account: Awaited<ReturnType<ObligationsService['resolveTargetAccount']>>;
        }> = [];
        let cashPartsTotal = Money.zero();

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

          const partMoney = Money.fromString(part.amount);
          if (part.method === '008') {
            cashPartsTotal = cashPartsTotal.add(partMoney);
          }

          preparedParts.push({
            paymentId: randomUUID(),
            partKey: body.parts.length === 1 ? idempotencyKey : `${idempotencyKey}:part:${idx}`,
            method: part.method,
            methodLabel: getEffectivePaymentMethodLabel(part.method, methodCfg.labelOverride),
            referenceNumber: refNumber,
            normalizedPartAmount: partMoney.toFixed(),
            partNote: part.note?.trim() || body.note?.trim() || null,
            account,
          });
        }

        let cashTendered: string | null = null;
        let cashChange: string | null = null;
        if (body.cashTendered !== undefined) {
          if (!cashPartsTotal.isPositive()) {
            throw new BadRequestException(
              'El efectivo recibido solo aplica cuando al menos una parte usa Efectivo.',
            );
          }
          try {
            const computed = calculateCashChange(cashPartsTotal.toFixed(), body.cashTendered);
            cashTendered = computed.tendered;
            cashChange = computed.change;
          } catch (err) {
            throw new BadRequestException(
              err instanceof Error ? err.message : 'Efectivo recibido insuficiente.',
            );
          }
        }

        const siblingObs = await tx
          .select()
          .from(paymentObligations)
          .where(
            obligationRow.saleId
              ? and(
                  eq(paymentObligations.organizationId, tenant.organizationId),
                  eq(paymentObligations.saleId, obligationRow.saleId),
                )
              : and(
                  eq(paymentObligations.organizationId, tenant.organizationId),
                  eq(paymentObligations.purchaseId, obligationRow.purchaseId ?? ''),
                ),
          )
          .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id));

        const totalInstallments = Math.max(1, siblingObs.length);
        const installmentIndex = Math.max(
          0,
          siblingObs.findIndex((o) => o.id === obligationRow.id),
        );

        let parentTotalRemainingBefore = Money.zero();
        for (const sib of siblingObs) {
          const sibSettled =
            sib.id === obligationRow.id
              ? priorSettled
              : await this.sumSettledAllocationsForObligation(tx, sib.id);
          const sibRem = Money.fromString(sib.expectedAmount).sub(Money.fromString(sibSettled));
          if (sibRem.isPositive()) {
            parentTotalRemainingBefore = parentTotalRemainingBefore.add(sibRem);
          }
        }
        const remainingBalanceAfter = parentTotalRemainingBefore.sub(requestedTotal);

        const [counterpartyRow] = parentCounterpartyId
          ? await tx
              .select()
              .from(counterparties)
              .where(eq(counterparties.id, parentCounterpartyId))
              .limit(1)
          : [];

        const receiptPartsSnapshot: PaymentReceiptPartSnapshot[] = preparedParts.map((p) => ({
          paymentId: p.paymentId,
          method: p.method,
          methodLabel: p.methodLabel,
          accountName: p.account.name,
          amount: p.normalizedPartAmount,
          referenceNumber: p.referenceNumber,
        }));

        const obligationRemainingAfter = remainingMoney.sub(requestedTotal);
        const createdReceipt = await this.paymentReceiptsService.issueReceiptInTx(tx, {
          organizationId: tenant.organizationId,
          direction: isPayable ? 'out' : 'in',
          saleId: obligationRow.saleId,
          purchaseId: obligationRow.purchaseId,
          paymentDate,
          currency: parentDocCurrency,
          totalAmount: requestedTotal.toFixed(),
          voucherType: parentVoucherType,
          voucherNumber: voucherLabel,
          counterpartyName: counterpartyRow
            ? counterpartyRow.tradeName?.trim() || counterpartyRow.legalName
            : isPayable
              ? 'Proveedor'
              : 'Sin identificar',
          counterpartyDocument:
            counterpartyRow && counterpartyRow.documentType !== '0'
              ? `${DOC_SHORT_LABELS[counterpartyRow.documentType]} ${counterpartyRow.documentNumber}`
              : null,
          recordedByName: tenant.userName,
          cashTendered,
          cashChange,
          remainingBalanceAfter: remainingBalanceAfter.isPositive()
            ? remainingBalanceAfter.toFixed()
            : '0.00',
          note: body.note?.trim() || null,
          parts: receiptPartsSnapshot,
          allocations: [
            {
              obligationId: obligationRow.id,
              installmentNumber: installmentIndex + 1,
              totalInstallments,
              dueDate: obligationRow.dueDate,
              allocatedAmount: requestedTotal.toFixed(),
              remainingAfter: obligationRemainingAfter.isPositive()
                ? obligationRemainingAfter.toFixed()
                : '0.00',
            },
          ],
          idempotencyKey,
          createdBy: tenant.userId,
        });

        const createdPayments: Payment[] = [];
        const createdAllocations: PaymentAllocation[] = [];
        const createdLedgerEntries: LedgerEntry[] = [];

        for (const p of preparedParts) {
          const [insertedPayment] = await tx
            .insert(payments)
            .values({
              id: p.paymentId,
              organizationId: tenant.organizationId,
              direction: isPayable ? 'out' : 'in',
              kind: isPayable ? 'purchase' : 'sale',
              saleId: obligationRow.saleId,
              purchaseId: obligationRow.purchaseId,
              receiptId: createdReceipt.id,
              accountId: p.account.id,
              method: p.method,
              referenceNumber: p.referenceNumber,
              amount: p.normalizedPartAmount,
              currency: parentDocCurrency,
              exchangeRate: parentDocExchangeRate,
              paymentDate,
              status: 'settled',
              idempotencyKey: p.partKey,
              note: p.partNote,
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
              allocatedAmount: p.normalizedPartAmount,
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
              accountId: p.account.id,
              direction: isPayable ? 'out' : 'in',
              amount: p.normalizedPartAmount,
              currency: parentDocCurrency,
              occurredAt,
              businessDate: paymentDate,
              sourceType: 'payment',
              sourcePaymentId: insertedPayment.id,
              sourceCashSessionId: null,
              sourceAdjustmentId: null,
              idempotencyKey: `payment:${p.partKey}`,
              note: p.partNote ? `${baseLedgerNote} · ${p.partNote}` : baseLedgerNote,
              createdBy: tenant.userId,
            })
            .returning();

          if (!insertedLedger) {
            throw new Error('Failed to insert ledger entry for obligation payment');
          }

          createdPayments.push(
            mapPaymentRow(
              insertedPayment,
              p.account.name,
              p.methodLabel,
              tenant.userName,
              createdReceipt.receiptNumber,
            ),
          );
          createdAllocations.push(mapAllocationRow(insertedAllocation));
          createdLedgerEntries.push(
            mapLedgerEntryRow(insertedLedger, p.account.name, p.account.kind, tenant.userName),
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
          receipt: createdReceipt,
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

  async batchPayObligations(
    tenant: TenantContext,
    rawIdempotencyKey: string | undefined,
    body: BatchPayObligationsBody,
  ): Promise<BatchPayObligationsResponse> {
    const idempotencyKey = requireIdempotencyKey(rawIdempotencyKey);
    const today = businessDate();
    const isPayable = body.kind === 'payable';

    if (isPayable && !tenant.ability.can('create', 'OutgoingPayment')) {
      throw new ForbiddenException('Tu perfil no tiene permiso para pagar cuentas de compras.');
    }

    const firstPartKey = body.parts.length === 1 ? idempotencyKey : `${idempotencyKey}:part:0`;

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant.organizationId}, 4004))`,
        );

        await this.paymentMethodsConfig.ensureDefaults(tx, tenant.organizationId);

        const existingReplay = await this.findBatchReplayByIdempotencyKey(
          tx,
          tenant.organizationId,
          idempotencyKey,
          firstPartKey,
        );
        if (existingReplay) {
          assertBatchReplayMatches(existingReplay, body);
          return existingReplay;
        }

        const [counterpartyRow] = await tx
          .select()
          .from(counterparties)
          .where(
            and(
              eq(counterparties.id, body.counterpartyId),
              eq(counterparties.organizationId, tenant.organizationId),
            ),
          )
          .limit(1);

        if (!counterpartyRow) {
          throw new NotFoundException('No encontramos el cliente o proveedor seleccionado.');
        }
        if (!isPayable && !counterpartyRow.isCustomer) {
          throw new BadRequestException('La entidad seleccionada no está registrada como cliente.');
        }
        if (isPayable && !counterpartyRow.isSupplier) {
          throw new BadRequestException(
            'La entidad seleccionada no está registrada como proveedor.',
          );
        }

        const requestedIds =
          body.allocationMode === 'manual'
            ? (body.allocations ?? []).map((a) => a.obligationId)
            : (body.obligationIds ?? []);

        const candidateObligationRows = await this.loadAndLockBatchCandidateObligations(
          tx,
          tenant,
          body.kind,
          body.counterpartyId,
          body.currency,
          requestedIds,
        );

        if (candidateObligationRows.length === 0) {
          throw new ConflictException(
            isPayable
              ? 'No hay comprobantes o cuotas pendientes de pago para este proveedor en esa moneda.'
              : 'No hay comprobantes o cuotas pendientes de cobro para este cliente en esa moneda.',
          );
        }

        const hydratedCandidates = await this.hydrateObligationListItems(
          tx,
          tenant.organizationId,
          candidateObligationRows,
          today,
        );

        const openCandidates = hydratedCandidates
          .filter(
            (h) =>
              h.docStatus === 'confirmed' && Money.fromString(h.item.remainingAmount).isPositive(),
          )
          .sort((a, b) => {
            if (a.item.dueDate !== b.item.dueDate) {
              return a.item.dueDate.localeCompare(b.item.dueDate);
            }
            if (a.item.issueDate !== b.item.issueDate) {
              return a.item.issueDate.localeCompare(b.item.issueDate);
            }
            if (a.item.voucherNumber !== b.item.voucherNumber) {
              return a.item.voucherNumber.localeCompare(b.item.voucherNumber);
            }
            if (a.item.installmentNumber !== b.item.installmentNumber) {
              return a.item.installmentNumber - b.item.installmentNumber;
            }
            return a.item.id.localeCompare(b.item.id);
          });

        if (openCandidates.length === 0) {
          throw new ConflictException(
            'Las cuotas seleccionadas ya están pagadas o pertenecen a comprobantes anulados.',
          );
        }

        const openMap = new Map(openCandidates.map((entry) => [entry.item.id, entry.item]));
        if (requestedIds.length > 0) {
          for (const reqId of requestedIds) {
            if (!openMap.has(reqId)) {
              throw new ConflictException(
                'Al menos una cuota seleccionada ya está liquidada o no corresponde al cliente/moneda elegido.',
              );
            }
          }
        }

        let requestedTotal = Money.zero();
        for (const part of body.parts) {
          requestedTotal = requestedTotal.add(Money.fromString(part.amount));
        }

        let totalCandidateRemaining = Money.zero();
        for (const entry of openCandidates) {
          totalCandidateRemaining = totalCandidateRemaining.add(
            Money.fromString(entry.item.remainingAmount),
          );
        }

        const targetAllocations: Array<{
          item: ObligationListItem;
          allocatedMoney: Money;
          remainingAfterMoney: Money;
        }> = [];

        if (body.allocationMode === 'fifo') {
          if (requestedTotal.gt(totalCandidateRemaining)) {
            throw new BadRequestException(
              `El total a registrar (${requestedTotal.toFixed()}) supera el saldo pendiente seleccionado (${totalCandidateRemaining.toFixed()}).`,
            );
          }

          const preview = previewFifoAllocations(
            requestedTotal.toFixed(),
            openCandidates.map((c) => ({
              id: c.item.id,
              installmentNumber: c.item.installmentNumber,
              dueDate: c.item.dueDate,
              remainingAmount: c.item.remainingAmount,
            })),
          );

          for (const p of preview) {
            const item = openMap.get(p.id);
            if (!item) continue;
            targetAllocations.push({
              item,
              allocatedMoney: Money.fromString(p.allocatedAmount),
              remainingAfterMoney: Money.fromString(p.remainingAfter),
            });
          }
        } else {
          let manualSum = Money.zero();
          for (const allocInput of body.allocations ?? []) {
            const item = openMap.get(allocInput.obligationId);
            if (!item) {
              throw new BadRequestException('Una de las cuotas indicadas no es válida.');
            }
            const allocMoney = Money.fromString(allocInput.amount);
            const itemRemaining = Money.fromString(item.remainingAmount);
            if (allocMoney.gt(itemRemaining)) {
              throw new ConflictException(
                `El abono para ${item.voucherNumber} (${allocMoney.toFixed()}) supera su saldo pendiente (${itemRemaining.toFixed()}).`,
              );
            }
            manualSum = manualSum.add(allocMoney);
            targetAllocations.push({
              item,
              allocatedMoney: allocMoney,
              remainingAfterMoney: itemRemaining.sub(allocMoney),
            });
          }

          if (!manualSum.equals(requestedTotal)) {
            throw new BadRequestException(
              `La suma de los montos asignados (${manualSum.toFixed()}) debe coincidir con el total del pago (${requestedTotal.toFixed()}).`,
            );
          }
        }

        if (targetAllocations.length === 0) {
          throw new BadRequestException('No se pudo asignar el pago a ninguna cuota pendiente.');
        }

        let latestIssueDate = targetAllocations[0]?.item.issueDate ?? today;
        for (const t of targetAllocations) {
          if (t.item.issueDate > latestIssueDate) {
            latestIssueDate = t.item.issueDate;
          }
        }

        const paymentDate = body.paymentDate ?? today;
        if (paymentDate > today) {
          throw new BadRequestException({
            error: 'Fecha inválida',
            message: `La fecha del pago (${paymentDate}) no puede ser posterior a hoy (${today}).`,
            errors: [{ path: 'paymentDate', message: 'La fecha no puede ser futura.' }],
          });
        }
        if (paymentDate < latestIssueDate) {
          throw new BadRequestException({
            error: 'Fecha inválida',
            message: `La fecha del pago (${paymentDate}) no puede ser anterior a la emisión más reciente incluida (${latestIssueDate}).`,
            errors: [
              {
                path: 'paymentDate',
                message: 'La fecha no puede ser anterior al comprobante más reciente.',
              },
            ],
          });
        }

        let resolvedExchangeRate: string | null = null;
        if (body.currency === 'USD') {
          if (body.exchangeRate?.trim()) {
            resolvedExchangeRate = parseExchangeRate(body.exchangeRate.trim());
          } else {
            const sortedByIssue = [...targetAllocations].sort((a, b) =>
              b.item.issueDate.localeCompare(a.item.issueDate),
            );
            resolvedExchangeRate =
              sortedByIssue.find((x) => x.item.exchangeRate !== null)?.item.exchangeRate ?? null;
          }
          if (!resolvedExchangeRate) {
            throw new BadRequestException(
              'Ingresa un tipo de cambio válido para pagos en dólares (USD).',
            );
          }
        }

        const methodConfigRows = await tx
          .select()
          .from(paymentMethodConfigs)
          .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId));
        const methodConfigMap = new Map(methodConfigRows.map((cfg) => [cfg.method, cfg]));
        const paymentDateThresholds = await this.loadActiveThresholds(tx, paymentDate);

        // Distinct documents covered by this batch payment
        const distinctDocsMap = new Map<
          string,
          { documentId: string; voucherNumber: string; documentTotal: string; issueDate: string }
        >();
        for (const t of targetAllocations) {
          if (!distinctDocsMap.has(t.item.documentId)) {
            distinctDocsMap.set(t.item.documentId, {
              documentId: t.item.documentId,
              voucherNumber: t.item.voucherNumber,
              documentTotal: t.item.documentTotal,
              issueDate: t.item.issueDate,
            });
          }
        }
        const distinctDocs = [...distinctDocsMap.values()];
        const isMultiDoc = distinctDocs.length > 1;
        const singleDocId =
          distinctDocs.length === 1 ? (distinctDocs[0]?.documentId ?? null) : null;

        const preparedParts: Array<{
          paymentId: string;
          partKey: string;
          method: PaymentMethod;
          methodLabel: string;
          referenceNumber: string | null;
          normalizedPartAmount: string;
          partNote: string | null;
          account: Awaited<ReturnType<ObligationsService['resolveTargetAccount']>>;
        }> = [];
        let cashPartsTotal = Money.zero();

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

          const totalBankingCheck = evaluateBankingLaw({
            amount: requestedTotal.toFixed(),
            currency: body.currency,
            method: part.method,
            thresholds: paymentDateThresholds,
            issueDate: paymentDate,
          });
          if (!totalBankingCheck.isMethodAllowed) {
            const prefix = body.currency === 'USD' ? 'US$' : 'S/';
            throw new BadRequestException({
              error: 'Bancarización obligatoria',
              message: `Como el pago total es desde ${prefix} ${totalBankingCheck.thresholdAmount}, debes usar banco, Yape, Plin o tarjeta.`,
              errors: [{ path: `parts.${idx}.method`, message: 'Usa un medio bancarizado.' }],
            });
          }

          for (const doc of distinctDocs) {
            const docThresholds =
              doc.issueDate === paymentDate
                ? paymentDateThresholds
                : await this.loadActiveThresholds(tx, doc.issueDate);
            const docBankingCheck = evaluateBankingLaw({
              amount: doc.documentTotal,
              currency: body.currency,
              method: part.method,
              thresholds: docThresholds,
              issueDate: doc.issueDate,
            });
            if (!docBankingCheck.isMethodAllowed) {
              const prefix = body.currency === 'USD' ? 'US$' : 'S/';
              throw new BadRequestException({
                error: 'Bancarización obligatoria',
                message: `El comprobante ${doc.voucherNumber} es desde ${prefix} ${docBankingCheck.thresholdAmount}: todo pago debe usar banco, Yape, Plin o tarjeta.`,
                errors: [{ path: `parts.${idx}.method`, message: 'Usa un medio bancarizado.' }],
              });
            }
          }

          const account = await this.resolveTargetAccount(
            tx,
            tenant.organizationId,
            part.method,
            body.currency,
            part.accountId,
          );

          if (isPayable && tenant.role === 'cashier' && account.kind !== 'cash_box') {
            throw new ForbiddenException(
              'Por tu perfil de Cajero, solo puedes registrar pagos de salida desde cajas físicas.',
            );
          }

          const partMoney = Money.fromString(part.amount);
          if (part.method === '008') {
            cashPartsTotal = cashPartsTotal.add(partMoney);
          }

          preparedParts.push({
            paymentId: randomUUID(),
            partKey: body.parts.length === 1 ? idempotencyKey : `${idempotencyKey}:part:${idx}`,
            method: part.method,
            methodLabel: getEffectivePaymentMethodLabel(part.method, methodCfg.labelOverride),
            referenceNumber: refNumber,
            normalizedPartAmount: partMoney.toFixed(),
            partNote: part.note?.trim() || body.note?.trim() || null,
            account,
          });
        }

        let cashTendered: string | null = null;
        let cashChange: string | null = null;
        if (body.cashTendered !== undefined) {
          if (!cashPartsTotal.isPositive()) {
            throw new BadRequestException(
              'El efectivo recibido solo aplica cuando al menos una parte usa Efectivo.',
            );
          }
          try {
            const computed = calculateCashChange(cashPartsTotal.toFixed(), body.cashTendered);
            cashTendered = computed.tendered;
            cashChange = computed.change;
          } catch (err) {
            throw new BadRequestException(
              err instanceof Error ? err.message : 'Efectivo recibido insuficiente.',
            );
          }
        }

        const counterpartyDisplayName =
          counterpartyRow.tradeName?.trim() || counterpartyRow.legalName;
        const counterpartyDocument =
          counterpartyRow.documentType !== '0'
            ? `${DOC_SHORT_LABELS[counterpartyRow.documentType]} ${counterpartyRow.documentNumber}`
            : null;

        const remainingBalanceAfter = totalCandidateRemaining.sub(requestedTotal);
        const receiptPartsSnapshot: PaymentReceiptPartSnapshot[] = preparedParts.map((p) => ({
          paymentId: p.paymentId,
          method: p.method,
          methodLabel: p.methodLabel,
          accountName: p.account.name,
          amount: p.normalizedPartAmount,
          referenceNumber: p.referenceNumber,
        }));

        const receiptAllocationsSnapshot: PaymentReceiptAllocationSnapshot[] =
          targetAllocations.map((t) => ({
            obligationId: t.item.id,
            voucherType: t.item.voucherType,
            voucherNumber: t.item.voucherNumber,
            installmentNumber: t.item.installmentNumber,
            totalInstallments: t.item.totalInstallments,
            dueDate: t.item.dueDate,
            allocatedAmount: t.allocatedMoney.toFixed(),
            remainingAfter: t.remainingAfterMoney.isPositive()
              ? t.remainingAfterMoney.toFixed()
              : '0.00',
          }));

        const voucherHeaderLabel = isMultiDoc
          ? `Varios comprobantes (${distinctDocs.length})`
          : (distinctDocs[0]?.voucherNumber ?? null);

        const createdReceipt = await this.paymentReceiptsService.issueReceiptInTx(tx, {
          organizationId: tenant.organizationId,
          direction: isPayable ? 'out' : 'in',
          saleId: !isPayable && !isMultiDoc ? singleDocId : null,
          purchaseId: isPayable && !isMultiDoc ? singleDocId : null,
          counterpartyId: body.counterpartyId,
          paymentDate,
          currency: body.currency,
          totalAmount: requestedTotal.toFixed(),
          voucherType: isMultiDoc ? null : (targetAllocations[0]?.item.voucherType ?? null),
          voucherNumber: voucherHeaderLabel,
          counterpartyName: counterpartyDisplayName,
          counterpartyDocument,
          recordedByName: tenant.userName,
          cashTendered,
          cashChange,
          remainingBalanceAfter: remainingBalanceAfter.isPositive()
            ? remainingBalanceAfter.toFixed()
            : '0.00',
          note: body.note?.trim() || null,
          parts: receiptPartsSnapshot,
          allocations: receiptAllocationsSnapshot,
          idempotencyKey,
          createdBy: tenant.userId,
        });

        const partAllocationCells = distributePartsAcrossAllocations(
          preparedParts.map((p) => p.normalizedPartAmount),
          targetAllocations.map((t) => ({
            obligationId: t.item.id,
            amount: t.allocatedMoney.toFixed(),
          })),
        );

        const createdPayments: Payment[] = [];
        const createdAllocations: PaymentAllocation[] = [];
        const createdLedgerEntries: LedgerEntry[] = [];

        const baseLedgerNote = isMultiDoc
          ? isPayable
            ? `Pago múltiple (${distinctDocs.length} comprobantes) · ${counterpartyDisplayName}`
            : `Cobro múltiple (${distinctDocs.length} comprobantes) · ${counterpartyDisplayName}`
          : isPayable
            ? `Pago compra ${voucherHeaderLabel ?? ''}`
            : `Abono venta ${voucherHeaderLabel ?? ''}`;

        for (let partIdx = 0; partIdx < preparedParts.length; partIdx += 1) {
          const p = preparedParts[partIdx];
          if (!p) continue;

          const [insertedPayment] = await tx
            .insert(payments)
            .values({
              id: p.paymentId,
              organizationId: tenant.organizationId,
              direction: isPayable ? 'out' : 'in',
              kind: isPayable ? 'purchase' : 'sale',
              saleId: !isPayable && !isMultiDoc ? singleDocId : null,
              purchaseId: isPayable && !isMultiDoc ? singleDocId : null,
              counterpartyId: body.counterpartyId,
              receiptId: createdReceipt.id,
              accountId: p.account.id,
              method: p.method,
              referenceNumber: p.referenceNumber,
              amount: p.normalizedPartAmount,
              currency: body.currency,
              exchangeRate: resolvedExchangeRate,
              paymentDate,
              status: 'settled',
              idempotencyKey: p.partKey,
              note: p.partNote,
              createdBy: tenant.userId,
            })
            .returning();

          if (!insertedPayment) {
            throw new Error('Failed to insert batch payment');
          }

          const cellsForPart = partAllocationCells.filter((c) => c.partIndex === partIdx);
          for (const cell of cellsForPart) {
            const [insertedAllocation] = await tx
              .insert(paymentAllocations)
              .values({
                organizationId: tenant.organizationId,
                paymentId: insertedPayment.id,
                obligationId: cell.obligationId,
                allocatedAmount: cell.allocatedAmount,
              })
              .returning();

            if (!insertedAllocation) {
              throw new Error('Failed to insert batch payment allocation');
            }
            createdAllocations.push(mapAllocationRow(insertedAllocation));
          }

          const occurredAt = new Date();
          const [insertedLedger] = await tx
            .insert(ledgerEntries)
            .values({
              organizationId: tenant.organizationId,
              accountId: p.account.id,
              direction: isPayable ? 'out' : 'in',
              amount: p.normalizedPartAmount,
              currency: body.currency,
              occurredAt,
              businessDate: paymentDate,
              sourceType: 'payment',
              sourcePaymentId: insertedPayment.id,
              sourceCashSessionId: null,
              sourceAdjustmentId: null,
              idempotencyKey: `payment:${p.partKey}`,
              note: p.partNote ? `${baseLedgerNote} · ${p.partNote}` : baseLedgerNote,
              createdBy: tenant.userId,
            })
            .returning();

          if (!insertedLedger) {
            throw new Error('Failed to insert ledger entry for batch payment');
          }

          createdPayments.push(
            mapPaymentRow(
              insertedPayment,
              p.account.name,
              p.methodLabel,
              tenant.userName,
              createdReceipt.receiptNumber,
            ),
          );
          createdLedgerEntries.push(
            mapLedgerEntryRow(insertedLedger, p.account.name, p.account.kind, tenant.userName),
          );
        }

        const updatedObligations = [];
        for (const t of targetAllocations) {
          const newSettledMoney = Money.fromString(t.item.paidAmount).add(t.allocatedMoney);
          const expectedMoney = Money.fromString(t.item.expectedAmount);
          const nextStatus: ObligationStatus = newSettledMoney.gte(expectedMoney)
            ? 'settled'
            : 'partial';

          const [updatedObRow] = await tx
            .update(paymentObligations)
            .set({ status: nextStatus })
            .where(eq(paymentObligations.id, t.item.id))
            .returning();

          if (!updatedObRow) {
            throw new Error('Failed to update obligation status in batch payment');
          }
          updatedObligations.push(mapObligationRow(updatedObRow, newSettledMoney.toFixed()));
        }

        return {
          payments: createdPayments,
          allocations: createdAllocations,
          obligations: updatedObligations,
          ledgerEntries: createdLedgerEntries,
          receipt: createdReceipt,
        };
      });
    } catch (error) {
      if (isPgTriggerException(error)) {
        throw new ConflictException(
          'El pago supera el saldo pendiente de al menos una cuota debido a otro movimiento simultáneo.',
        );
      }
      if (isPgUniqueViolation(error)) {
        const replayed = await withOrganization(
          this.database.db,
          tenant.organizationId,
          async (tx) =>
            this.findBatchReplayByIdempotencyKey(
              tx,
              tenant.organizationId,
              idempotencyKey,
              firstPartKey,
            ),
        );
        if (replayed) {
          assertBatchReplayMatches(replayed, body);
          return replayed;
        }
      }
      throw error;
    }
  }

  private async loadAndLockBatchCandidateObligations(
    tx: OrganizationTx,
    tenant: TenantContext,
    kind: ObligationKind,
    counterpartyId: string,
    currency: Currency,
    requestedIds: string[],
  ): Promise<PaymentObligationRow[]> {
    if (requestedIds.length > 0) {
      const sortedIds = [...requestedIds].sort();
      const obRows = await tx
        .select()
        .from(paymentObligations)
        .where(
          and(
            eq(paymentObligations.organizationId, tenant.organizationId),
            inArray(paymentObligations.id, sortedIds),
          ),
        )
        .orderBy(asc(paymentObligations.id))
        .for('update');

      if (obRows.length !== requestedIds.length) {
        throw new NotFoundException('No encontramos una o más cuotas seleccionadas.');
      }
      if (obRows.some((r) => r.kind !== kind)) {
        throw new BadRequestException(
          'No puedes mezclar cuentas por cobrar y por pagar en un mismo pago.',
        );
      }

      if (kind === 'receivable') {
        const saleIds = [
          ...new Set(obRows.map((r) => r.saleId).filter((v): v is string => v !== null)),
        ];
        if (saleIds.length === 0 || obRows.some((r) => r.saleId === null)) {
          throw new BadRequestException(
            'Una de las cuotas seleccionadas no pertenece a una venta.',
          );
        }
        const saleRows = await tx
          .select()
          .from(sales)
          .where(
            and(eq(sales.organizationId, tenant.organizationId), inArray(sales.id, saleIds.sort())),
          )
          .orderBy(asc(sales.id))
          .for('update');
        if (saleRows.length !== saleIds.length) {
          throw new NotFoundException('No encontramos uno de los comprobantes seleccionados.');
        }
        for (const s of saleRows) {
          if (s.counterpartyId !== counterpartyId) {
            throw new BadRequestException(
              'Todos los comprobantes de un cobro múltiple deben pertenecer al mismo cliente.',
            );
          }
          if (s.currency.trim() !== currency) {
            throw new BadRequestException(
              'Todos los comprobantes de un cobro múltiple deben estar en la misma moneda.',
            );
          }
          if (s.status !== 'confirmed') {
            throw new ConflictException('Uno de los comprobantes seleccionados está anulado.');
          }
          if (tenant.role === 'seller' && s.createdBy !== tenant.userId) {
            throw new ForbiddenException('Solo puedes cobrar comprobantes registrados por ti.');
          }
        }
      } else {
        const purchaseIds = [
          ...new Set(obRows.map((r) => r.purchaseId).filter((v): v is string => v !== null)),
        ];
        if (purchaseIds.length === 0 || obRows.some((r) => r.purchaseId === null)) {
          throw new BadRequestException(
            'Una de las cuotas seleccionadas no pertenece a una compra.',
          );
        }
        const purchaseRows = await tx
          .select()
          .from(purchases)
          .where(
            and(
              eq(purchases.organizationId, tenant.organizationId),
              inArray(purchases.id, purchaseIds.sort()),
            ),
          )
          .orderBy(asc(purchases.id))
          .for('update');
        if (purchaseRows.length !== purchaseIds.length) {
          throw new NotFoundException('No encontramos una de las compras seleccionadas.');
        }
        for (const p of purchaseRows) {
          if (p.supplierId !== counterpartyId) {
            throw new BadRequestException(
              'Todos los comprobantes de un pago múltiple deben pertenecer al mismo proveedor.',
            );
          }
          if (p.currency.trim() !== currency) {
            throw new BadRequestException(
              'Todos los comprobantes de un pago múltiple deben estar en la misma moneda.',
            );
          }
          if (p.status !== 'confirmed') {
            throw new ConflictException('Una de las compras seleccionadas está anulada.');
          }
        }
      }

      return obRows;
    }

    if (kind === 'receivable') {
      const saleFilters = [
        eq(sales.organizationId, tenant.organizationId),
        eq(sales.counterpartyId, counterpartyId),
        eq(sales.status, 'confirmed'),
        sql`TRIM(${sales.currency}) = ${currency}`,
      ];
      if (tenant.role === 'seller') {
        saleFilters.push(eq(sales.createdBy, tenant.userId));
      }
      const saleRows = await tx
        .select({ id: sales.id })
        .from(sales)
        .where(and(...saleFilters))
        .orderBy(asc(sales.id))
        .for('update');
      const saleIds = saleRows.map((s) => s.id);
      if (saleIds.length === 0) return [];

      return tx
        .select()
        .from(paymentObligations)
        .where(
          and(
            eq(paymentObligations.organizationId, tenant.organizationId),
            eq(paymentObligations.kind, 'receivable'),
            inArray(paymentObligations.saleId, saleIds),
            sql`${paymentObligations.status} <> 'settled'`,
          ),
        )
        .orderBy(asc(paymentObligations.id))
        .for('update');
    }

    const purchaseRows = await tx
      .select({ id: purchases.id })
      .from(purchases)
      .where(
        and(
          eq(purchases.organizationId, tenant.organizationId),
          eq(purchases.supplierId, counterpartyId),
          eq(purchases.status, 'confirmed'),
          sql`TRIM(${purchases.currency}) = ${currency}`,
        ),
      )
      .orderBy(asc(purchases.id))
      .for('update');
    const purchaseIds = purchaseRows.map((p) => p.id);
    if (purchaseIds.length === 0) return [];

    return tx
      .select()
      .from(paymentObligations)
      .where(
        and(
          eq(paymentObligations.organizationId, tenant.organizationId),
          eq(paymentObligations.kind, 'payable'),
          inArray(paymentObligations.purchaseId, purchaseIds),
          sql`${paymentObligations.status} <> 'settled'`,
        ),
      )
      .orderBy(asc(paymentObligations.id))
      .for('update');
  }

  private async findBatchReplayByIdempotencyKey(
    tx: OrganizationTx,
    organizationId: string,
    idempotencyKey: string,
    firstPartKey: string,
  ): Promise<BatchPayObligationsResponse | null> {
    const firstMatches = await tx
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.organizationId, organizationId),
          inArray(payments.idempotencyKey, [idempotencyKey, firstPartKey]),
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

    const obIds = [...new Set(allocRows.map((a) => a.obligationId))];
    const obRows =
      obIds.length > 0
        ? await tx
            .select()
            .from(paymentObligations)
            .where(inArray(paymentObligations.id, obIds))
            .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id))
        : [];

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

    const receipt =
      (await this.paymentReceiptsService.findByIdempotencyKeyInTx(
        tx,
        organizationId,
        idempotencyKey,
      )) ??
      (anchor.receiptId
        ? await this.paymentReceiptsService.findByIdInTx(tx, organizationId, anchor.receiptId)
        : null);
    if (!receipt) {
      throw new NotFoundException('No encontramos el recibo de pago asociado.');
    }

    const mappedObs = [];
    for (const ob of obRows) {
      const settled = await this.sumSettledAllocationsForObligation(tx, ob.id);
      mappedObs.push(mapObligationRow(ob, settled));
    }

    return {
      payments: matchingPayments.map((p) =>
        mapPaymentRow(
          p,
          accountMap.get(p.accountId)?.name ?? 'Cuenta',
          getEffectivePaymentMethodLabel(
            p.method as PaymentMethod,
            methodOverrideMap.get(p.method) ?? null,
          ),
          actorMap.get(p.createdBy) ?? 'Usuario',
          receipt.receiptNumber,
        ),
      ),
      allocations: allocRows.map(mapAllocationRow),
      obligations: mappedObs,
      ledgerEntries: ledgerRows.map((l) =>
        mapLedgerEntryRow(
          l,
          accountMap.get(l.accountId)?.name ?? 'Cuenta',
          (accountMap.get(l.accountId)?.kind ?? 'cash_box') as AccountKind,
          actorMap.get(l.createdBy) ?? 'Usuario',
        ),
      ),
      receipt,
    };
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

    const allocReceiptIds = allocationJoined
      .map((r) => r.payment.receiptId)
      .filter((id): id is string => id !== null);
    const receiptNumberMap = await this.paymentReceiptsService.loadReceiptNumbersMap(
      tx,
      organizationId,
      allocReceiptIds,
    );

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
        receiptId: row.payment.receiptId ?? null,
        receiptNumber: row.payment.receiptId
          ? (receiptNumberMap.get(row.payment.receiptId) ?? null)
          : null,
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

    const receipt =
      (await this.paymentReceiptsService.findByIdempotencyKeyInTx(
        tx,
        organizationId,
        idempotencyKey,
      )) ??
      (anchor.receiptId
        ? await this.paymentReceiptsService.findByIdInTx(tx, organizationId, anchor.receiptId)
        : null);
    if (!receipt) {
      throw new NotFoundException('No encontramos el recibo de pago asociado al abono.');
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
          receipt.receiptNumber,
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
      receipt,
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
}

function assertBatchReplayMatches(
  existing: BatchPayObligationsResponse,
  body: BatchPayObligationsBody,
) {
  if (
    existing.receipt.direction !== (body.kind === 'payable' ? 'out' : 'in') ||
    existing.receipt.currency !== body.currency ||
    (existing.receipt.counterpartyId && existing.receipt.counterpartyId !== body.counterpartyId) ||
    existing.payments.length !== body.parts.length
  ) {
    throw new ConflictException('Esta clave de idempotencia ya fue usada para otro pago.');
  }
  for (let i = 0; i < body.parts.length; i += 1) {
    const expectedPart = body.parts[i];
    const existingPayment = existing.payments[i];
    if (!expectedPart || !existingPayment) {
      throw new ConflictException('Esta clave de idempotencia ya fue usada para otro pago.');
    }
    const normalizedExpectedAmount = Money.fromString(expectedPart.amount).toFixed();
    if (
      existingPayment.method !== expectedPart.method ||
      existingPayment.amount !== normalizedExpectedAmount
    ) {
      throw new ConflictException(
        'Esta clave de idempotencia ya fue usada para un pago con otro monto o medio.',
      );
    }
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
