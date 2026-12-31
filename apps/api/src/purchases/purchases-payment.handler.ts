import { randomUUID } from 'node:crypto';
import type {
  Payment,
  PaymentObligation,
  PaymentReceiptAllocationSnapshot,
  PaymentReceiptPartSnapshot,
  PayPurchaseBody,
  PayPurchaseResponse,
  Purchase,
} from '@gestion-comercial/contract';
import {
  accounts,
  type CounterpartyRow,
  counterparties,
  type LedgerEntryRow,
  ledgerEntries,
  type OrganizationTx,
  type PaymentAllocationRow,
  type PaymentObligationRow,
  type PurchaseRow,
  paymentAllocations,
  paymentMethodConfigs,
  paymentObligations,
  payments,
  purchases,
  user,
} from '@gestion-comercial/db';
import {
  businessDate,
  type CounterpartyDocumentType,
  calculateCashChange,
  evaluateBankingLaw,
  formatVoucherId,
  getEffectivePaymentMethodLabel,
  Money,
  type PaymentMethod,
} from '@gestion-comercial/domain';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import {
  loadActiveThresholds,
  resolveTargetAccount,
  sumSettledAllocationsByObligationIds,
  sumSettledAllocationsForObligation,
} from '../common/financial-helpers.js';
import { mapLedgerEntryRow } from '../ledger/ledger.service.js';
import type { PaymentReceiptsService } from '../payment-receipts/payment-receipts.service.js';
import { mapAllocationRow, mapObligationRow, mapPaymentRow } from '../payments/payments.service.js';

const DOC_SHORT_LABELS: Record<CounterpartyDocumentType, string> = {
  '1': 'DNI',
  '6': 'RUC',
  '4': 'CE',
  '7': 'Pasaporte',
  '0': 'Sin doc.',
};

export interface PurchasePaymentDependencies {
  paymentReceiptsService: PaymentReceiptsService;
  loadPaymentSummariesForPurchases: (
    tx: OrganizationTx,
    organizationId: string,
    purchaseIds: string[],
    today: string,
  ) => Promise<Map<string, { paidAmount: string; hasOverdue: boolean }>>;
  mapPurchaseRow: (
    row: PurchaseRow,
    supplierRow: CounterpartyRow,
    createdByName: string | null | undefined,
    paidAmountRaw: string,
    hasOverdue?: boolean,
  ) => Purchase;
}

export function assertPayPurchaseReplayMatches(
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

export async function recordPurchasePaymentInTx(
  tx: OrganizationTx,
  deps: PurchasePaymentDependencies,
  tenant: TenantContext,
  idempotencyKey: string,
  purchaseRow: PurchaseRow,
  supplier: CounterpartyRow,
  obligationRows: PaymentObligationRow[],
  paymentInput: PayPurchaseBody,
  today: string,
): Promise<PayPurchaseResponse> {
  const priorTotalsMap = await sumSettledAllocationsByObligationIds(
    tx,
    obligationRows.map((ob) => ob.id),
  );

  let priorTotalSettled = Money.zero();
  let totalRemainingMoney = Money.zero();
  const obStates: Array<{
    row: PaymentObligationRow;
    priorSettled: Money;
    remaining: Money;
  }> = [];

  for (const ob of obligationRows) {
    const prior = priorTotalsMap.get(ob.id) ?? Money.zero();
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

  const [methodConfigRows, thresholds] = await Promise.all([
    tx
      .select()
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId)),
    loadActiveThresholds(tx, tenant.organizationId, purchaseRow.issueDate),
  ]);
  const methodConfigMap = new Map(methodConfigRows.map((cfg) => [cfg.method, cfg]));
  const purchaseCurrency = purchaseRow.currency.trim() === 'USD' ? 'USD' : 'PEN';

  const preparedParts: Array<{
    paymentId: string;
    partKey: string;
    method: PaymentMethod;
    methodLabel: string;
    referenceNumber: string | null;
    amountMoney: Money;
    amountText: string;
    account: Awaited<ReturnType<typeof resolveTargetAccount>>;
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

    const account = await resolveTargetAccount(tx, {
      tenant,
      method: part.method,
      currency: purchaseCurrency,
      requestedAccountId: part.accountId,
      restrictCashierToCashBox: true,
    });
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

  const obRemainingMutable = obStates.map((s) => s.remaining);
  const obDeltaAlloc = obStates.map(() => Money.zero());
  const allocPlan: Array<{
    paymentId: string;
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
  const createdReceipt = await deps.paymentReceiptsService.issueReceiptInTx(tx, {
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
    purchase: deps.mapPurchaseRow(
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

export async function findPurchasePayReplayByIdempotencyKey(
  tx: OrganizationTx,
  deps: PurchasePaymentDependencies,
  organizationId: string,
  idempotencyKey: string,
): Promise<PayPurchaseResponse | null> {
  const existingReceipt = await deps.paymentReceiptsService.findByIdempotencyKeyInTx(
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
      ? await deps.paymentReceiptsService.findByIdInTx(tx, organizationId, firstPayment.receiptId)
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
  const [accountRows, configRows, authorRows, summaryMap, obSettledAmount] = await Promise.all([
    tx.select().from(accounts).where(inArray(accounts.id, accountIds)),
    tx
      .select()
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, organizationId)),
    tx.select({ name: user.name }).from(user).where(eq(user.id, firstPayment.createdBy)).limit(1),
    deps.loadPaymentSummariesForPurchases(
      tx,
      organizationId,
      [purchaseJoined.purchase.id],
      businessDate(),
    ),
    sumSettledAllocationsForObligation(tx, obligationRow.id),
  ]);

  const accountMap = new Map(accountRows.map((a) => [a.id, a]));
  const configMap = new Map(configRows.map((c) => [c.method, c.labelOverride]));
  const authorName = authorRows[0]?.name ?? 'Usuario';

  const mappedPayments = matchingPayments.map((p) => {
    const acc = accountMap.get(p.accountId);
    const methodLabel = getEffectivePaymentMethodLabel(p.method, configMap.get(p.method) ?? null);
    return mapPaymentRow(p, acc?.name ?? 'Cuenta', methodLabel, authorName, receipt.receiptNumber);
  });

  const firstAccount = accountMap.get(firstPayment.accountId);
  const firstMappedPayment = mappedPayments[0];
  if (!firstAccount || !firstMappedPayment) return null;

  const purchaseSummary = summaryMap.get(purchaseJoined.purchase.id);
  const obligation: PaymentObligation = mapObligationRow(obligationRow, obSettledAmount);

  return {
    purchase: deps.mapPurchaseRow(
      purchaseJoined.purchase,
      purchaseJoined.supplier,
      purchaseJoined.createdByName,
      purchaseSummary?.paidAmount ?? obSettledAmount,
      purchaseSummary?.hasOverdue ?? false,
    ),
    payment: firstMappedPayment,
    payments: mappedPayments,
    obligation,
    allocation: mapAllocationRow(firstAlloc),
    ledgerEntry: mapLedgerEntryRow(ledgerRow, firstAccount.name, firstAccount.kind, authorName),
    receipt,
  };
}
