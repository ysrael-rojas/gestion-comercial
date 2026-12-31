import type { ReversePaymentBody, ReversePaymentResponse } from '@gestion-comercial/contract';
import {
  accounts,
  type LedgerEntryRow,
  ledgerEntries,
  type OrganizationTx,
  type PaymentRow,
  paymentAllocations,
  paymentMethodConfigs,
  paymentObligations,
  payments,
  user,
  withOrganization,
} from '@gestion-comercial/db';
import { getEffectivePaymentMethodLabel, Money } from '@gestion-comercial/domain';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { ADVISORY_LOCK_DOMAIN, acquireDomainLock } from '../common/advisory-locks.js';
import {
  sumSettledAllocationsByObligationIds,
  sumSettledAllocationsForObligation,
} from '../common/financial-helpers.js';
import { requireIdempotencyKey } from '../common/idempotency.js';
import { mapLedgerEntryRow } from '../ledger/ledger.service.js';
import type { PaymentsHandlerDependencies } from './payments-create.handler.js';

async function buildReverseResponse(
  tx: OrganizationTx,
  deps: PaymentsHandlerDependencies,
  organizationId: string,
  paymentRow: PaymentRow,
  ledgerRow: LedgerEntryRow,
): Promise<ReversePaymentResponse> {
  const [accountRow] = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, paymentRow.accountId), eq(accounts.organizationId, organizationId)))
    .limit(1);

  if (!accountRow) {
    throw new NotFoundException('No encontramos la cuenta del cobro.');
  }

  const [allocRow] = await tx
    .select()
    .from(paymentAllocations)
    .where(
      and(
        eq(paymentAllocations.organizationId, organizationId),
        eq(paymentAllocations.paymentId, paymentRow.id),
      ),
    )
    .limit(1);

  const [obligationRow] = allocRow
    ? await tx
        .select()
        .from(paymentObligations)
        .where(
          and(
            eq(paymentObligations.id, allocRow.obligationId),
            eq(paymentObligations.organizationId, organizationId),
          ),
        )
        .limit(1)
    : [];

  if (!obligationRow) {
    throw new NotFoundException('No encontramos la obligación asociada al cobro.');
  }

  const [configRows, paymentAuthorRows, ledgerAuthorRows, settledAmount, receipt] =
    await Promise.all([
      tx
        .select()
        .from(paymentMethodConfigs)
        .where(
          and(
            eq(paymentMethodConfigs.organizationId, organizationId),
            eq(paymentMethodConfigs.method, paymentRow.method),
          ),
        )
        .limit(1),
      tx.select({ name: user.name }).from(user).where(eq(user.id, paymentRow.createdBy)).limit(1),
      tx.select({ name: user.name }).from(user).where(eq(user.id, ledgerRow.createdBy)).limit(1),
      sumSettledAllocationsForObligation(tx, obligationRow.id),
      paymentRow.receiptId
        ? deps.paymentReceiptsService.findByIdInTx(tx, organizationId, paymentRow.receiptId)
        : Promise.resolve(null),
    ]);

  const methodLabel = getEffectivePaymentMethodLabel(
    paymentRow.method,
    configRows[0]?.labelOverride,
  );

  return {
    payment: deps.mapPaymentRow(
      paymentRow,
      accountRow.name,
      methodLabel,
      paymentAuthorRows[0]?.name,
      receipt?.receiptNumber ?? null,
    ),
    obligation: deps.mapObligationRow(obligationRow, settledAmount),
    ledgerEntry: mapLedgerEntryRow(
      ledgerRow,
      accountRow.name,
      accountRow.kind,
      ledgerAuthorRows[0]?.name ?? 'Usuario',
    ),
  };
}

export async function executeReversePayment(
  deps: PaymentsHandlerDependencies,
  tenant: TenantContext,
  paymentId: string,
  rawIdempotencyKey: string | undefined,
  body: ReversePaymentBody,
): Promise<ReversePaymentResponse> {
  const idempotencyKey = requireIdempotencyKey(rawIdempotencyKey);
  const reverseLedgerKey = `reverse:${idempotencyKey}`;

  return withOrganization(deps.database.db, tenant.organizationId, async (tx) => {
    await acquireDomainLock(tx, tenant.organizationId, ADVISORY_LOCK_DOMAIN.PAYMENTS_OBLIGATIONS);

    const [existingPayment] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.id, paymentId), eq(payments.organizationId, tenant.organizationId)))
      .for('update')
      .limit(1);

    if (!existingPayment) {
      throw new NotFoundException('No encontramos el pago o cobro indicado.');
    }

    const isOutgoing = existingPayment.direction === 'out';

    const [existingReversalLedger] = await tx
      .select()
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.organizationId, tenant.organizationId),
          eq(ledgerEntries.idempotencyKey, reverseLedgerKey),
        ),
      )
      .limit(1);

    if (existingReversalLedger) {
      if (existingReversalLedger.sourcePaymentId !== existingPayment.id) {
        throw new ConflictException(
          'La clave de idempotencia ya fue usada para revertir otro pago.',
        );
      }
      return buildReverseResponse(
        tx,
        deps,
        tenant.organizationId,
        existingPayment,
        existingReversalLedger,
      );
    }

    if (existingPayment.status === 'reversed') {
      throw new ConflictException(
        isOutgoing
          ? 'Este pago ya fue revertido anteriormente.'
          : 'Este cobro ya fue revertido anteriormente.',
      );
    }

    const [reversedPayment] = await tx
      .update(payments)
      .set({ status: 'reversed' })
      .where(
        and(
          eq(payments.id, existingPayment.id),
          eq(payments.organizationId, tenant.organizationId),
        ),
      )
      .returning();

    if (!reversedPayment) {
      throw new Error('Failed to mark payment as reversed');
    }

    const allocRows = await tx
      .select()
      .from(paymentAllocations)
      .where(
        and(
          eq(paymentAllocations.organizationId, tenant.organizationId),
          eq(paymentAllocations.paymentId, existingPayment.id),
        ),
      );

    // Orden determinista de locks sobre payment_obligations para prevenir deadlocks
    const sortedObligationIds = [...new Set(allocRows.map((a) => a.obligationId))].sort();
    if (sortedObligationIds.length > 0) {
      const lockedObligations = await tx
        .select()
        .from(paymentObligations)
        .where(
          and(
            eq(paymentObligations.organizationId, tenant.organizationId),
            inArray(paymentObligations.id, sortedObligationIds),
          ),
        )
        .orderBy(asc(paymentObligations.id))
        .for('update');

      const settledTotals = await sumSettledAllocationsByObligationIds(
        tx,
        lockedObligations.map((ob) => ob.id),
      );

      for (const obligationRow of lockedObligations) {
        const settledMoney = settledTotals.get(obligationRow.id) ?? Money.zero();
        const expectedMoney = Money.fromString(obligationRow.expectedAmount);
        const nextStatus = settledMoney.isZero()
          ? 'pending'
          : settledMoney.gte(expectedMoney)
            ? 'settled'
            : 'partial';

        await tx
          .update(paymentObligations)
          .set({ status: nextStatus })
          .where(
            and(
              eq(paymentObligations.id, obligationRow.id),
              eq(paymentObligations.organizationId, tenant.organizationId),
            ),
          );
      }
    }

    const [account] = await tx
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.id, existingPayment.accountId),
          eq(accounts.organizationId, tenant.organizationId),
        ),
      )
      .limit(1);

    if (!account) {
      throw new NotFoundException('No encontramos la cuenta del cobro original.');
    }

    const reasonText = body.reason?.trim();
    const baseNote = isOutgoing ? 'Reversión de pago' : 'Reversión de cobro';
    const noteText = reasonText ? `${baseNote}: ${reasonText}` : baseNote;

    const occurredAt = new Date();
    const [counterLedger] = await tx
      .insert(ledgerEntries)
      .values({
        organizationId: tenant.organizationId,
        accountId: account.id,
        direction: existingPayment.direction === 'in' ? 'out' : 'in',
        amount: existingPayment.amount,
        currency: existingPayment.currency.trim(),
        occurredAt,
        businessDate: sql`(${occurredAt.toISOString()}::timestamptz AT TIME ZONE 'America/Lima')::date`,
        sourceType: 'payment',
        sourcePaymentId: reversedPayment.id,
        sourceCashSessionId: null,
        sourceAdjustmentId: null,
        idempotencyKey: reverseLedgerKey,
        note: noteText,
        createdBy: tenant.userId,
      })
      .returning();

    if (!counterLedger) {
      throw new Error('Failed to insert reversal ledger entry');
    }

    if (reversedPayment.receiptId) {
      await deps.paymentReceiptsService.voidReceiptInTx(
        tx,
        tenant.organizationId,
        reversedPayment.receiptId,
        reasonText,
      );
    }

    return buildReverseResponse(tx, deps, tenant.organizationId, reversedPayment, counterLedger);
  });
}
