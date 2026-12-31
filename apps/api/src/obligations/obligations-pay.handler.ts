import { randomUUID } from 'node:crypto';
import type {
  LedgerEntry,
  Payment,
  PaymentAllocation,
  PaymentReceiptPartSnapshot,
  PayObligationBody,
  PayObligationResponse,
} from '@gestion-comercial/contract';
import {
  accounts,
  counterparties,
  ledgerEntries,
  type OrganizationTx,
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
  type Currency,
  calculateCashChange,
  evaluateBankingLaw,
  formatVoucherId,
  getEffectivePaymentMethodLabel,
  Money,
  type ObligationStatus,
  type PaymentMethod,
  type VoucherType,
} from '@gestion-comercial/domain';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { ADVISORY_LOCK_DOMAIN, acquireDomainLock } from '../common/advisory-locks.js';
import {
  loadActiveThresholds,
  resolveTargetAccount,
  sumSettledAllocationsByObligationIds,
  sumSettledAllocationsForObligation,
} from '../common/financial-helpers.js';
import { requireIdempotencyKey } from '../common/idempotency.js';
import { isPgTriggerException, isPgUniqueViolation } from '../common/pg-errors.js';
import type { PaymentMethodsConfigService } from '../config/payment-methods.service.js';
import type { DatabaseService } from '../db/database.service.js';
import { mapLedgerEntryRow } from '../ledger/ledger.service.js';
import type { PaymentReceiptsService } from '../payment-receipts/payment-receipts.service.js';
import { mapAllocationRow, mapPaymentRow } from '../payments/payments.service.js';
import { DOC_SHORT_LABELS, hydrateObligationListItems } from './obligations-hydration.helper.js';

export interface ObligationsHandlerDependencies {
  database: DatabaseService;
  paymentMethodsConfig: PaymentMethodsConfigService;
  paymentReceiptsService: PaymentReceiptsService;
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

async function findSplitReplayByIdempotencyKey(
  tx: OrganizationTx,
  deps: ObligationsHandlerDependencies,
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
    .where(
      and(
        eq(paymentObligations.id, expectedObligationId),
        eq(paymentObligations.organizationId, organizationId),
      ),
    )
    .limit(1);

  if (!obligationRow) {
    throw new NotFoundException('No encontramos la cuota asociada al abono.');
  }

  const accountIds = [...new Set(matchingPayments.map((p) => p.accountId))];
  const actorIds = [...new Set(matchingPayments.map((p) => p.createdBy))];

  const [ledgerRows, accountRows, methodConfigs, actorRows, hydrated] = await Promise.all([
    tx
      .select()
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.organizationId, organizationId),
          inArray(ledgerEntries.sourcePaymentId, paymentIds),
        ),
      ),
    accountIds.length > 0
      ? tx.select().from(accounts).where(inArray(accounts.id, accountIds))
      : Promise.resolve([]),
    tx
      .select()
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, organizationId)),
    actorIds.length > 0
      ? tx.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, actorIds))
      : Promise.resolve([]),
    hydrateObligationListItems(
      tx,
      deps.paymentReceiptsService,
      organizationId,
      [obligationRow],
      today,
    ),
  ]);

  const hydratedItem = hydrated[0]?.item;
  if (!hydratedItem) {
    throw new NotFoundException('No encontramos la cuota asociada al abono.');
  }

  const receipt =
    (await deps.paymentReceiptsService.findByIdempotencyKeyInTx(
      tx,
      organizationId,
      idempotencyKey,
    )) ??
    (anchor.receiptId
      ? await deps.paymentReceiptsService.findByIdInTx(tx, organizationId, anchor.receiptId)
      : null);
  if (!receipt) {
    throw new NotFoundException('No encontramos el recibo de pago asociado al abono.');
  }

  const accountMap = new Map(accountRows.map((a) => [a.id, a]));
  const methodOverrideMap = new Map(methodConfigs.map((c) => [c.method, c.labelOverride]));
  const actorMap = new Map(actorRows.map((u) => [u.id, u.name]));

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

export async function executePayObligation(
  deps: ObligationsHandlerDependencies,
  tenant: TenantContext,
  obligationId: string,
  rawIdempotencyKey: string | undefined,
  body: PayObligationBody,
): Promise<PayObligationResponse> {
  const idempotencyKey = requireIdempotencyKey(rawIdempotencyKey);
  const today = businessDate();
  const firstPartKey = body.parts.length === 1 ? idempotencyKey : `${idempotencyKey}:part:0`;

  try {
    return await withOrganization(deps.database.db, tenant.organizationId, async (tx) => {
      await acquireDomainLock(tx, tenant.organizationId, ADVISORY_LOCK_DOMAIN.PAYMENTS_OBLIGATIONS);

      await deps.paymentMethodsConfig.ensureDefaults(tx, tenant.organizationId);

      const existingReplay = await findSplitReplayByIdempotencyKey(
        tx,
        deps,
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

      const priorSettled = await sumSettledAllocationsForObligation(tx, obligationRow.id);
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

      const [methodConfigRows, thresholds] = await Promise.all([
        tx
          .select()
          .from(paymentMethodConfigs)
          .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId)),
        loadActiveThresholds(tx, tenant.organizationId, parentIssueDate),
      ]);
      const methodConfigMap = new Map(methodConfigRows.map((cfg) => [cfg.method, cfg]));

      const preparedParts: Array<{
        paymentId: string;
        partKey: string;
        method: PaymentMethod;
        methodLabel: string;
        referenceNumber: string | null;
        normalizedPartAmount: string;
        partNote: string | null;
        account: Awaited<ReturnType<typeof resolveTargetAccount>>;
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

        const account = await resolveTargetAccount(tx, {
          tenant,
          method: part.method,
          currency: parentDocCurrency,
          requestedAccountId: part.accountId,
          restrictCashierToCashBox: isPayable,
        });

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

      const siblingSettledMap = await sumSettledAllocationsByObligationIds(
        tx,
        siblingObs.map((sib) => sib.id),
      );

      const totalInstallments = Math.max(1, siblingObs.length);
      const installmentIndex = Math.max(
        0,
        siblingObs.findIndex((o) => o.id === obligationRow.id),
      );

      let parentTotalRemainingBefore = Money.zero();
      for (const sib of siblingObs) {
        const sibSettled =
          sib.id === obligationRow.id
            ? priorSettledMoney
            : (siblingSettledMap.get(sib.id) ?? Money.zero());
        const sibRem = Money.fromString(sib.expectedAmount).sub(sibSettled);
        if (sibRem.isPositive()) {
          parentTotalRemainingBefore = parentTotalRemainingBefore.add(sibRem);
        }
      }
      const remainingBalanceAfter = parentTotalRemainingBefore.sub(requestedTotal);

      const [counterpartyRow] = parentCounterpartyId
        ? await tx
            .select()
            .from(counterparties)
            .where(
              and(
                eq(counterparties.id, parentCounterpartyId),
                eq(counterparties.organizationId, tenant.organizationId),
              ),
            )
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
      const createdReceipt = await deps.paymentReceiptsService.issueReceiptInTx(tx, {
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

      const hydratedAfter = await hydrateObligationListItems(
        tx,
        deps.paymentReceiptsService,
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
      const replayed = await withOrganization(deps.database.db, tenant.organizationId, async (tx) =>
        findSplitReplayByIdempotencyKey(
          tx,
          deps,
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
