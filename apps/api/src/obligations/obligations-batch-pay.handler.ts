import { randomUUID } from 'node:crypto';
import type {
  BatchPayObligationsBody,
  BatchPayObligationsResponse,
  LedgerEntry,
  ObligationListItem,
  Payment,
  PaymentAllocation,
  PaymentReceiptAllocationSnapshot,
  PaymentReceiptPartSnapshot,
} from '@gestion-comercial/contract';
import {
  accounts,
  counterparties,
  ledgerEntries,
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
  type Currency,
  calculateCashChange,
  distributePartsAcrossAllocations,
  evaluateBankingLaw,
  getEffectivePaymentMethodLabel,
  Money,
  type ObligationKind,
  type ObligationStatus,
  type PaymentMethod,
  parseExchangeRate,
  previewFifoAllocations,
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
} from '../common/financial-helpers.js';
import { requireIdempotencyKey } from '../common/idempotency.js';
import { isPgTriggerException, isPgUniqueViolation } from '../common/pg-errors.js';
import { mapLedgerEntryRow } from '../ledger/ledger.service.js';
import { mapAllocationRow, mapObligationRow, mapPaymentRow } from '../payments/payments.service.js';
import { DOC_SHORT_LABELS, hydrateObligationListItems } from './obligations-hydration.helper.js';
import type { ObligationsHandlerDependencies } from './obligations-pay.handler.js';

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

async function loadAndLockBatchCandidateObligations(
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
        throw new BadRequestException('Una de las cuotas seleccionadas no pertenece a una venta.');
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
        throw new BadRequestException('Una de las cuotas seleccionadas no pertenece a una compra.');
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

async function findBatchReplayByIdempotencyKey(
  tx: OrganizationTx,
  deps: ObligationsHandlerDependencies,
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
  const accountIds = [...new Set(matchingPayments.map((p) => p.accountId))];
  const actorIds = [...new Set(matchingPayments.map((p) => p.createdBy))];

  const [obRows, ledgerRows, accountRows, methodConfigs, actorRows, settledTotals] =
    await Promise.all([
      obIds.length > 0
        ? tx
            .select()
            .from(paymentObligations)
            .where(
              and(
                eq(paymentObligations.organizationId, organizationId),
                inArray(paymentObligations.id, obIds),
              ),
            )
            .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id))
        : Promise.resolve([]),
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
      sumSettledAllocationsByObligationIds(tx, obIds),
    ]);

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
    throw new NotFoundException('No encontramos el recibo de pago asociado.');
  }

  const accountMap = new Map(accountRows.map((a) => [a.id, a]));
  const methodOverrideMap = new Map(methodConfigs.map((c) => [c.method, c.labelOverride]));
  const actorMap = new Map(actorRows.map((u) => [u.id, u.name]));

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
    obligations: obRows.map((ob) =>
      mapObligationRow(ob, (settledTotals.get(ob.id) ?? Money.zero()).toFixed()),
    ),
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

export async function executeBatchPayObligations(
  deps: ObligationsHandlerDependencies,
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
    return await withOrganization(deps.database.db, tenant.organizationId, async (tx) => {
      await acquireDomainLock(tx, tenant.organizationId, ADVISORY_LOCK_DOMAIN.PAYMENTS_OBLIGATIONS);

      await deps.paymentMethodsConfig.ensureDefaults(tx, tenant.organizationId);

      const existingReplay = await findBatchReplayByIdempotencyKey(
        tx,
        deps,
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
        throw new BadRequestException('La entidad seleccionada no está registrada como proveedor.');
      }

      const requestedIds =
        body.allocationMode === 'manual'
          ? (body.allocations ?? []).map((a) => a.obligationId)
          : (body.obligationIds ?? []);

      const candidateObligationRows = await loadAndLockBatchCandidateObligations(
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

      const hydratedCandidates = await hydrateObligationListItems(
        tx,
        deps.paymentReceiptsService,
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

      const [methodConfigRows, paymentDateThresholds] = await Promise.all([
        tx
          .select()
          .from(paymentMethodConfigs)
          .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId)),
        loadActiveThresholds(tx, tenant.organizationId, paymentDate),
      ]);
      const methodConfigMap = new Map(methodConfigRows.map((cfg) => [cfg.method, cfg]));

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
      const singleDocId = distinctDocs.length === 1 ? (distinctDocs[0]?.documentId ?? null) : null;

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
              : await loadActiveThresholds(tx, tenant.organizationId, doc.issueDate);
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

        const account = await resolveTargetAccount(tx, {
          tenant,
          method: part.method,
          currency: body.currency,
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

      const receiptAllocationsSnapshot: PaymentReceiptAllocationSnapshot[] = targetAllocations.map(
        (t) => ({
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
        }),
      );

      const voucherHeaderLabel = isMultiDoc
        ? `Varios comprobantes (${distinctDocs.length})`
        : (distinctDocs[0]?.voucherNumber ?? null);

      const createdReceipt = await deps.paymentReceiptsService.issueReceiptInTx(tx, {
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
      const replayed = await withOrganization(deps.database.db, tenant.organizationId, async (tx) =>
        findBatchReplayByIdempotencyKey(
          tx,
          deps,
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
