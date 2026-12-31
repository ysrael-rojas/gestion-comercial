import { randomUUID } from 'node:crypto';
import type {
  CreatePaymentBody,
  CreatePaymentResponse,
  Payment,
  PaymentAllocation,
  PaymentObligation,
  PaymentReceiptAllocationSnapshot,
  PaymentReceiptPartSnapshot,
} from '@gestion-comercial/contract';
import {
  accounts,
  counterparties,
  type LedgerEntryRow,
  ledgerEntries,
  type OrganizationTx,
  type PaymentAllocationRow,
  type PaymentObligationRow,
  type PaymentRow,
  paymentAllocations,
  paymentMethodConfigs,
  paymentObligations,
  payments,
  sales,
  user,
  withOrganization,
} from '@gestion-comercial/db';
import {
  businessDate,
  type CounterpartyDocumentType,
  type Currency,
  calculateCashChange,
  evaluateBankingLaw,
  formatVoucherId,
  getEffectivePaymentMethodLabel,
  Money,
  type PaymentMethod,
} from '@gestion-comercial/domain';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { ADVISORY_LOCK_DOMAIN, acquireDomainLock } from '../common/advisory-locks.js';
import {
  loadActiveThresholds,
  resolveTargetAccount,
  sumSettledAllocationsByObligationIds,
  sumSettledAllocationsForObligation,
} from '../common/financial-helpers.js';
import { requireIdempotencyKey } from '../common/idempotency.js';
import { isPgUniqueViolation } from '../common/pg-errors.js';
import type { PaymentMethodsConfigService } from '../config/payment-methods.service.js';
import type { DatabaseService } from '../db/database.service.js';
import { mapLedgerEntryRow } from '../ledger/ledger.service.js';
import type { PaymentReceiptsService } from '../payment-receipts/payment-receipts.service.js';

const DOC_SHORT_LABELS: Record<CounterpartyDocumentType, string> = {
  '1': 'DNI',
  '6': 'RUC',
  '4': 'CE',
  '7': 'Pasaporte',
  '0': 'Sin doc.',
};

export interface PaymentsHandlerDependencies {
  database: DatabaseService;
  paymentMethodsConfig: PaymentMethodsConfigService;
  paymentReceiptsService: PaymentReceiptsService;
  mapPaymentRow: (
    row: PaymentRow,
    accountName: string,
    methodLabel: string,
    createdByName: string | null | undefined,
    receiptNumber?: string | null,
  ) => Payment;
  mapObligationRow: (row: PaymentObligationRow, settledAmount: string) => PaymentObligation;
  mapAllocationRow: (row: PaymentAllocationRow) => PaymentAllocation;
}

function assertCreatePaymentReplayMatches(
  existing: CreatePaymentResponse,
  body: CreatePaymentBody,
  normalizedAmount: string,
): void {
  const sameSale = existing.payment.saleId === body.saleId;
  const sameAmount = Money.fromString(existing.receipt.totalAmount).equals(
    Money.fromString(normalizedAmount),
  );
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
      : existing.payments.length === 1 && existing.payment.method === body.method;

  if (!sameSale || !sameParts || !sameAmount) {
    throw new ConflictException(
      'Ya existe otro cobro distinto registrado con la misma clave de idempotencia.',
    );
  }
}

async function findPaymentReplayByIdempotencyKey(
  tx: OrganizationTx,
  deps: PaymentsHandlerDependencies,
  organizationId: string,
  idempotencyKey: string,
): Promise<CreatePaymentResponse | null> {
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
  if (!firstPayment) return null;

  const receipt =
    existingReceipt ??
    (firstPayment.receiptId
      ? await deps.paymentReceiptsService.findByIdInTx(tx, organizationId, firstPayment.receiptId)
      : null);
  if (!receipt) return null;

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
  if (!firstAlloc) return null;

  const [obligationRow] = await tx
    .select()
    .from(paymentObligations)
    .where(
      and(
        eq(paymentObligations.id, firstAlloc.obligationId),
        eq(paymentObligations.organizationId, organizationId),
      ),
    )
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

  if (!obligationRow || !ledgerRow) return null;

  const accountIds = [...new Set(matchingPayments.map((p) => p.accountId))];
  const [accountRows, configRows, authorRows, settledAmount] = await Promise.all([
    tx.select().from(accounts).where(inArray(accounts.id, accountIds)),
    tx
      .select()
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, organizationId)),
    tx.select({ name: user.name }).from(user).where(eq(user.id, firstPayment.createdBy)).limit(1),
    sumSettledAllocationsForObligation(tx, obligationRow.id),
  ]);

  const accountMap = new Map(accountRows.map((a) => [a.id, a]));
  const configMap = new Map(configRows.map((c) => [c.method, c.labelOverride]));
  const authorName = authorRows[0]?.name ?? 'Usuario';

  const mappedPayments = matchingPayments.map((p) => {
    const acc = accountMap.get(p.accountId);
    const methodLabel = getEffectivePaymentMethodLabel(p.method, configMap.get(p.method) ?? null);
    return deps.mapPaymentRow(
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

  return {
    payment: firstMappedPayment,
    payments: mappedPayments,
    obligation: deps.mapObligationRow(obligationRow, settledAmount),
    allocation: deps.mapAllocationRow(firstAlloc),
    ledgerEntry: mapLedgerEntryRow(ledgerRow, firstAccount.name, firstAccount.kind, authorName),
    receipt,
  };
}

export async function executeCreatePayment(
  deps: PaymentsHandlerDependencies,
  tenant: TenantContext,
  rawIdempotencyKey: string | undefined,
  body: CreatePaymentBody,
): Promise<CreatePaymentResponse> {
  const idempotencyKey = requireIdempotencyKey(rawIdempotencyKey);
  const today = businessDate();

  const normalizedParts =
    body.parts && body.parts.length > 0
      ? body.parts
      : body.method && body.amount
        ? [
            {
              method: body.method,
              amount: body.amount,
              referenceNumber: body.referenceNumber ?? null,
              accountId: body.accountId,
            },
          ]
        : [];

  if (normalizedParts.length === 0) {
    throw new BadRequestException('Agrega al menos un medio de pago válido.');
  }

  let totalRequestedMoney = Money.zero();
  for (const part of normalizedParts) {
    if (part.method === '013') {
      throw new BadRequestException(
        'Elige una forma de pago real (Efectivo, Yape, Plin, tarjeta o banco).',
      );
    }
    totalRequestedMoney = totalRequestedMoney.add(Money.fromString(part.amount));
  }
  const normalizedAmount = totalRequestedMoney.toFixed();

  try {
    return await withOrganization(deps.database.db, tenant.organizationId, async (tx) => {
      await acquireDomainLock(tx, tenant.organizationId, ADVISORY_LOCK_DOMAIN.PAYMENTS_OBLIGATIONS);

      await deps.paymentMethodsConfig.ensureDefaults(tx, tenant.organizationId);

      const existingPaymentReplay = await findPaymentReplayByIdempotencyKey(
        tx,
        deps,
        tenant.organizationId,
        idempotencyKey,
      );
      if (existingPaymentReplay) {
        assertCreatePaymentReplayMatches(existingPaymentReplay, body, normalizedAmount);
        return existingPaymentReplay;
      }

      const [saleRow] = await tx
        .select()
        .from(sales)
        .where(and(eq(sales.id, body.saleId), eq(sales.organizationId, tenant.organizationId)))
        .for('update')
        .limit(1);

      if (!saleRow) {
        throw new NotFoundException('No encontramos la venta indicada.');
      }
      if (tenant.role === 'seller' && saleRow.createdBy !== tenant.userId) {
        throw new ForbiddenException('Solo puedes registrar cobros sobre tus propias ventas.');
      }
      if (saleRow.status !== 'confirmed') {
        throw new ConflictException('Solo puedes cobrar ventas confirmadas que no estén anuladas.');
      }

      const paymentDate = body.paymentDate ?? today;
      if (paymentDate > today) {
        throw new BadRequestException({
          error: 'Fecha inválida',
          message: `La fecha del cobro (${paymentDate}) no puede ser posterior a hoy (${today}).`,
          errors: [{ path: 'paymentDate', message: 'La fecha no puede ser futura.' }],
        });
      }
      if (paymentDate < saleRow.issueDate) {
        throw new BadRequestException({
          error: 'Fecha inválida',
          message: `La fecha del cobro (${paymentDate}) no puede ser anterior a la emisión del comprobante (${saleRow.issueDate}).`,
          errors: [
            { path: 'paymentDate', message: 'La fecha no puede ser anterior a la emisión.' },
          ],
        });
      }

      const [methodConfigRows, thresholds] = await Promise.all([
        tx
          .select()
          .from(paymentMethodConfigs)
          .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId)),
        loadActiveThresholds(tx, tenant.organizationId, saleRow.issueDate),
      ]);
      const methodConfigMap = new Map(methodConfigRows.map((cfg) => [cfg.method, cfg]));
      const saleCurrency: Currency = saleRow.currency.trim() === 'USD' ? 'USD' : 'PEN';

      let obligationRows = await tx
        .select()
        .from(paymentObligations)
        .where(
          and(
            eq(paymentObligations.organizationId, tenant.organizationId),
            eq(paymentObligations.saleId, saleRow.id),
          ),
        )
        .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id))
        .for('update');

      if (obligationRows.length === 0) {
        const [createdObligation] = await tx
          .insert(paymentObligations)
          .values({
            organizationId: tenant.organizationId,
            kind: 'receivable',
            saleId: saleRow.id,
            purchaseId: null,
            dueDate: saleRow.creditDueDate ?? saleRow.issueDate,
            expectedAmount: saleRow.total,
            status: 'pending',
            createdBy: tenant.userId,
          })
          .returning();

        if (!createdObligation) {
          throw new Error('Failed to create payment obligation for sale');
        }
        obligationRows = [createdObligation];
      }

      const priorTotalsMap = await sumSettledAllocationsByObligationIds(
        tx,
        obligationRows.map((ob) => ob.id),
      );

      let totalRemaining = Money.zero();
      const obStates: Array<{
        row: PaymentObligationRow;
        priorSettled: Money;
        remaining: Money;
      }> = [];

      for (const ob of obligationRows) {
        const prior = priorTotalsMap.get(ob.id) ?? Money.zero();
        const rem = Money.fromString(ob.expectedAmount).sub(prior);
        const clampedRem = rem.isPositive() ? rem : Money.zero();
        totalRemaining = totalRemaining.add(clampedRem);
        obStates.push({ row: ob, priorSettled: prior, remaining: clampedRem });
      }

      if (totalRequestedMoney.gt(totalRemaining)) {
        throw new ConflictException(
          `El monto (${normalizedAmount}) supera el saldo pendiente (${totalRemaining.toFixed()}) de esta venta.`,
        );
      }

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
          amount: saleRow.total,
          currency: saleCurrency,
          method: part.method,
          thresholds,
          issueDate: saleRow.issueDate,
        });
        if (!bankingCheck.isMethodAllowed) {
          const prefix = saleCurrency === 'USD' ? 'US$' : 'S/';
          throw new BadRequestException({
            error: 'Bancarización obligatoria',
            message: `Como esta venta es desde ${prefix} ${bankingCheck.thresholdAmount}, todo cobro debe ir por banco, Yape, Plin o tarjeta.`,
            errors: [{ path: 'method', message: 'Usa un medio de pago bancarizado.' }],
          });
        }

        const account = await resolveTargetAccount(tx, {
          tenant,
          method: part.method,
          currency: saleCurrency,
          requestedAccountId: part.accountId,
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
      if (body.cashTendered !== undefined) {
        if (!cashPartsTotal.isPositive()) {
          throw new BadRequestException(
            'El efectivo recibido solo aplica cuando al menos una parte se cobra en Efectivo.',
          );
        }
        try {
          const computedChange = calculateCashChange(cashPartsTotal.toFixed(), body.cashTendered);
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

      const voucherLabel =
        saleRow.series && saleRow.correlativo !== null
          ? formatVoucherId(saleRow.series.trim(), saleRow.correlativo)
          : `Venta #${saleRow.internalNumber}`;

      const [customerRow] = saleRow.counterpartyId
        ? await tx
            .select()
            .from(counterparties)
            .where(
              and(
                eq(counterparties.id, saleRow.counterpartyId),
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
        amount: p.amountText,
        referenceNumber: p.referenceNumber,
      }));

      const remainingBalanceAfter = totalRemaining.sub(totalRequestedMoney);
      const createdReceipt = await deps.paymentReceiptsService.issueReceiptInTx(tx, {
        organizationId: tenant.organizationId,
        direction: 'in',
        saleId: saleRow.id,
        purchaseId: null,
        paymentDate,
        currency: saleCurrency,
        totalAmount: normalizedAmount,
        voucherType: saleRow.voucherType,
        voucherNumber: voucherLabel,
        counterpartyName: customerRow
          ? customerRow.tradeName?.trim() || customerRow.legalName
          : 'Sin identificar',
        counterpartyDocument:
          customerRow && customerRow.documentType !== '0'
            ? `${DOC_SHORT_LABELS[customerRow.documentType]} ${customerRow.documentNumber}`
            : null,
        recordedByName: tenant.userName,
        cashTendered,
        cashChange,
        remainingBalanceAfter: remainingBalanceAfter.isPositive()
          ? remainingBalanceAfter.toFixed()
          : '0.00',
        note: body.note?.trim() || null,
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
            direction: 'in',
            kind: 'sale',
            saleId: saleRow.id,
            purchaseId: null,
            receiptId: createdReceipt.id,
            accountId: p.account.id,
            method: p.method,
            referenceNumber: p.referenceNumber,
            amount: p.amountText,
            currency: saleCurrency,
            exchangeRate: saleRow.exchangeRate ?? null,
            paymentDate,
            status: 'settled',
            idempotencyKey: p.partKey,
            note: body.note?.trim() || null,
            createdBy: tenant.userId,
          })
          .returning();

        if (!createdPayment) {
          throw new Error('Failed to insert payment');
        }

        mappedPayments.push(
          deps.mapPaymentRow(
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
            direction: 'in',
            amount: p.amountText,
            currency: p.account.currency.trim(),
            occurredAt,
            businessDate: paymentDate,
            sourceType: 'payment',
            sourcePaymentId: createdPayment.id,
            sourceCashSessionId: null,
            sourceAdjustmentId: null,
            idempotencyKey: `payment:${p.partKey}`,
            note: `Cobro venta ${voucherLabel}`,
            createdBy: tenant.userId,
          })
          .returning();

        if (!createdLedger) {
          throw new Error('Failed to insert ledger entry for payment');
        }

        if (!firstLedger) {
          firstLedger = createdLedger;
          firstLedgerPart = p;
        }
      }

      let firstAllocation: PaymentAllocationRow | null = null;
      for (const item of allocPlan) {
        const [createdAlloc] = await tx
          .insert(paymentAllocations)
          .values({
            organizationId: tenant.organizationId,
            paymentId: item.paymentId,
            obligationId: item.obligationId,
            allocatedAmount: item.allocatedMoney.toFixed(),
          })
          .returning();

        if (!createdAlloc) {
          throw new Error('Failed to insert payment allocation');
        }
        if (!firstAllocation) {
          firstAllocation = createdAlloc;
        }
      }

      let primaryUpdatedObligation: PaymentObligationRow | null = null;
      let primarySettledText = '0.00';

      for (let i = 0; i < obStates.length; i += 1) {
        const obState = obStates[i];
        const delta = obDeltaAlloc[i];
        if (!obState || !delta?.isPositive()) continue;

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
          throw new Error('Failed to update obligation status');
        }

        if (!primaryUpdatedObligation) {
          primaryUpdatedObligation = updatedOb;
          primarySettledText = newObSettled.toFixed();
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
        throw new Error('Failed to finalize sale payment');
      }

      return {
        payment: primaryPayment,
        payments: mappedPayments,
        obligation: deps.mapObligationRow(primaryUpdatedObligation, primarySettledText),
        allocation: deps.mapAllocationRow(firstAllocation),
        ledgerEntry: mapLedgerEntryRow(
          firstLedger,
          firstLedgerPart.account.name,
          firstLedgerPart.account.kind,
          tenant.userName,
        ),
        receipt: createdReceipt,
      };
    });
  } catch (error) {
    if (isPgUniqueViolation(error)) {
      const replayed = await withOrganization(deps.database.db, tenant.organizationId, async (tx) =>
        findPaymentReplayByIdempotencyKey(tx, deps, tenant.organizationId, idempotencyKey),
      );
      if (replayed) {
        assertCreatePaymentReplayMatches(replayed, body, normalizedAmount);
        return replayed;
      }
    }
    throw error;
  }
}
