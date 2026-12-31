import {
  type AccountRow,
  accounts,
  legalThresholds,
  type OrganizationTx,
  paymentAllocations,
  payments,
  taxRates,
} from '@gestion-comercial/db';
import {
  type Currency,
  DEFAULT_IGV_RATE,
  formatDisplayDate,
  getCompatibleAccountKinds,
  type LegalThresholdRuleInput,
  Money,
  type PaymentMethod,
} from '@gestion-comercial/domain';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { pickCompatibleAccount } from '../config/payment-methods.service.js';

export async function loadActiveThresholds(
  tx: OrganizationTx,
  organizationId: string,
  onDate: string,
): Promise<LegalThresholdRuleInput[]> {
  const rows = await tx
    .select()
    .from(legalThresholds)
    .where(
      and(
        eq(legalThresholds.organizationId, organizationId),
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

export async function resolveIgvRateForDate(
  tx: OrganizationTx,
  organizationId: string,
  issueDate: string,
  allowDefaultFallback = false,
): Promise<string> {
  const [rateRow] = await tx
    .select({ rate: taxRates.rate })
    .from(taxRates)
    .where(
      and(
        eq(taxRates.organizationId, organizationId),
        eq(taxRates.kind, 'igv'),
        lte(taxRates.validFrom, issueDate),
        or(isNull(taxRates.validTo), gte(taxRates.validTo, issueDate)),
      ),
    )
    .orderBy(desc(taxRates.validFrom))
    .limit(1);

  if (!rateRow) {
    if (allowDefaultFallback) {
      return DEFAULT_IGV_RATE;
    }
    throw new BadRequestException(
      `No encontramos una tasa de IGV vigente para la fecha ${formatDisplayDate(issueDate)}. Regístrala en Configuración → Impuestos y límites.`,
    );
  }

  return rateRow.rate;
}

export async function sumSettledAllocationsForObligation(
  tx: OrganizationTx,
  obligationId: string,
): Promise<string> {
  const [row] = await tx
    .select({
      total: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
    })
    .from(paymentAllocations)
    .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
    .where(and(eq(paymentAllocations.obligationId, obligationId), eq(payments.status, 'settled')));

  return Money.fromString(row?.total ?? '0.00').toFixed();
}

/**
 * Consulta agregada en bloque para evitar N+1 al hidratar o recalcular cuotas hermanas.
 */
export async function sumSettledAllocationsByObligationIds(
  tx: OrganizationTx,
  obligationIds: string[],
): Promise<Map<string, Money>> {
  const totals = new Map<string, Money>();
  if (obligationIds.length === 0) {
    return totals;
  }

  const rows = await tx
    .select({
      obligationId: paymentAllocations.obligationId,
      total: sql<string>`COALESCE(SUM(${paymentAllocations.allocatedAmount}), 0)`,
    })
    .from(paymentAllocations)
    .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
    .where(
      and(inArray(paymentAllocations.obligationId, obligationIds), eq(payments.status, 'settled')),
    )
    .groupBy(paymentAllocations.obligationId);

  for (const row of rows) {
    totals.set(row.obligationId, Money.fromString(row.total ?? '0.00'));
  }
  return totals;
}

export interface ResolveTargetAccountParams {
  tenant: TenantContext;
  method: PaymentMethod;
  currency: Currency;
  requestedAccountId?: string | null;
  restrictCashierToCashBox?: boolean;
}

/**
 * Resuelve y valida la cuenta destino/origen para un pago o cobro,
 * aplicando compatibilidad de método, moneda y (en pagos de salida) restricción
 * de `cashier` a `cash_box`.
 */
export async function resolveTargetAccount(
  tx: OrganizationTx,
  params: ResolveTargetAccountParams,
): Promise<AccountRow> {
  const { tenant, method, currency, requestedAccountId, restrictCashierToCashBox = false } = params;
  const compatibleKinds = getCompatibleAccountKinds(method);

  if (requestedAccountId) {
    const [account] = await tx
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.id, requestedAccountId),
          eq(accounts.organizationId, tenant.organizationId),
        ),
      )
      .limit(1);

    if (!account) {
      throw new NotFoundException('No encontramos la cuenta seleccionada.');
    }
    if (!account.isActive) {
      throw new ConflictException('La cuenta seleccionada está desactivada.');
    }
    if (account.currency.trim() !== currency) {
      throw new BadRequestException(
        `La cuenta elegida está en ${account.currency.trim()} y el movimiento es en ${currency}.`,
      );
    }
    if (restrictCashierToCashBox && tenant.role === 'cashier' && account.kind !== 'cash_box') {
      throw new ForbiddenException(
        'Tu perfil de Cajero solo puede registrar salidas desde cajas físicas.',
      );
    }
    if (compatibleKinds.length > 0 && !compatibleKinds.includes(account.kind)) {
      throw new BadRequestException('La cuenta elegida no corresponde a esta forma de pago.');
    }
    return account;
  }

  const candidateRows = await tx
    .select()
    .from(accounts)
    .where(
      and(
        eq(accounts.organizationId, tenant.organizationId),
        eq(accounts.isActive, true),
        eq(accounts.currency, currency),
      ),
    )
    .orderBy(asc(accounts.name));

  const allowedCandidates =
    restrictCashierToCashBox && tenant.role === 'cashier'
      ? candidateRows.filter((row) => row.kind === 'cash_box')
      : candidateRows;

  const chosen = pickCompatibleAccount(method, allowedCandidates);
  if (!chosen) {
    if (
      restrictCashierToCashBox &&
      tenant.role === 'cashier' &&
      !compatibleKinds.includes('cash_box')
    ) {
      throw new ForbiddenException(
        'Tu perfil de Cajero solo puede pagar desde cajas físicas. Pídele al Administrador pagar por banco o billetera.',
      );
    }
    if (compatibleKinds.includes('cash_box')) {
      throw new ConflictException(
        `Te falta crear tu caja en ${currency} para registrar este movimiento en efectivo.`,
      );
    }
    throw new ConflictException(
      `Te falta crear una cuenta compatible en ${currency} (billetera Yape/Plin o banco) en Cajas y bancos.`,
    );
  }

  return chosen;
}

export function assertInstallmentDatesWithinRange(
  installments: Array<{ dueDate: string }>,
  issueDate: string,
  creditDueDate: string,
): void {
  for (let i = 0; i < installments.length; i += 1) {
    const item = installments[i];
    if (!item) continue;
    if (item.dueDate < issueDate || item.dueDate > creditDueDate) {
      throw new BadRequestException(
        `La cuota #${i + 1} (${item.dueDate}) debe vencer entre la fecha de emisión (${issueDate}) y la fecha límite (${creditDueDate}).`,
      );
    }
  }
}
