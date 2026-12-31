import type {
  CheckSaleNumberResponse,
  CreateSaleBody,
  CreateSaleResponse,
  PaymentObligation,
  Sale,
  SaleNumberWarning,
} from '@gestion-comercial/contract';
import {
  counterparties,
  type OrganizationTx,
  paymentObligations,
  sales,
  type VoucherSeriesRow,
  voucherSeries,
  withOrganization,
} from '@gestion-comercial/db';
import {
  assertInstallmentsSumEqualsTotal,
  buildInstallmentScheduleByDueDate,
  businessDate,
  convertToPen,
  deriveSaleAmounts,
  evaluateUnidentifiedBoleta,
  Money,
  nextCorrelativo,
  normalizeSeriesCode,
  parseExchangeRate,
  type VoucherType,
} from '@gestion-comercial/domain';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { ADVISORY_LOCK_DOMAIN, acquireDomainLock } from '../common/advisory-locks.js';
import {
  assertInstallmentDatesWithinRange,
  loadActiveThresholds,
  resolveIgvRateForDate,
} from '../common/financial-helpers.js';
import { normalizeOptionalIdempotencyKey } from '../common/idempotency.js';
import { isPgUniqueViolation } from '../common/pg-errors.js';
import type { DatabaseService } from '../db/database.service.js';

export interface SalesCreateDependencies {
  database: DatabaseService;
  evaluateNumber: (
    tx: OrganizationTx,
    organizationId: string,
    voucherType: VoucherType,
    normalizedSeries: string,
    correlativo: number,
    lockedSeriesRow?: VoucherSeriesRow,
  ) => Promise<CheckSaleNumberResponse>;
  nextInternalNumber: (tx: OrganizationTx, organizationId: string) => Promise<number>;
  mapSaleRow: (
    row: typeof sales.$inferSelect,
    counterpartyRow: typeof counterparties.$inferSelect | null,
    createdByName: string | null | undefined,
    summary?: {
      paidAmount: string;
      paymentStatus: 'pending' | 'partial' | 'paid' | 'overdue' | 'voided';
    },
  ) => Sale;
  mapSaleObligationRow: (
    row: typeof paymentObligations.$inferSelect,
    settledAmount: string,
  ) => PaymentObligation;
}

async function findSaleReplayByIdempotencyKey(
  tx: OrganizationTx,
  deps: SalesCreateDependencies,
  tenant: TenantContext,
  idempotencyKey: string,
  body: CreateSaleBody,
  today: string,
): Promise<CreateSaleResponse | null> {
  const [existing] = await tx
    .select()
    .from(sales)
    .where(
      and(
        eq(sales.organizationId, tenant.organizationId),
        eq(sales.idempotencyKey, idempotencyKey),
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
  const seriesMatches =
    body.origin !== 'external' ||
    ((body.series ? normalizeSeriesCode(body.series) : null) === existing.series &&
      (body.correlativo ?? null) === existing.correlativo);

  if (
    existing.voucherType !== body.voucherType ||
    existing.counterpartyId !== body.counterpartyId ||
    existing.currency.trim() !== body.currency ||
    existing.total !== derived.total ||
    existing.paymentCondition !== body.paymentCondition ||
    existing.origin !== body.origin ||
    !seriesMatches
  ) {
    throw new ConflictException(
      'Esta clave de idempotencia ya fue usada para registrar otra venta distinta.',
    );
  }

  const [customer] = existing.counterpartyId
    ? await tx
        .select()
        .from(counterparties)
        .where(
          and(
            eq(counterparties.id, existing.counterpartyId),
            eq(counterparties.organizationId, tenant.organizationId),
          ),
        )
        .limit(1)
    : [];

  const existingObligations = await tx
    .select()
    .from(paymentObligations)
    .where(
      and(
        eq(paymentObligations.organizationId, tenant.organizationId),
        eq(paymentObligations.saleId, existing.id),
      ),
    )
    .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id));

  const mappedObligations = existingObligations.map((ob) => deps.mapSaleObligationRow(ob, '0.00'));
  const saleDto = deps.mapSaleRow(existing, customer ?? null, tenant.userName, {
    paidAmount: '0.00',
    paymentStatus:
      existing.status === 'voided'
        ? 'voided'
        : mappedObligations.some((ob) => ob.dueDate < today)
          ? 'overdue'
          : 'pending',
  });

  return {
    ...saleDto,
    obligations: mappedObligations,
    warnings: [],
  };
}

function resolveInstallmentSchedule(
  body: CreateSaleBody,
  issueDate: string,
  total: string,
): {
  creditDueDate: string | null;
  installmentCount: number;
  schedule: Array<{ dueDate: string; amount: string }>;
} {
  if (body.paymentCondition === 'cash') {
    if (body.creditDueDate || (body.installmentCount ?? 1) > 1) {
      throw new BadRequestException(
        'Las ventas al contado no tienen fecha límite de crédito ni cuotas.',
      );
    }
    if (body.installments && body.installments.length > 1) {
      throw new BadRequestException('Las ventas al contado no se dividen en cuotas.');
    }
    return {
      creditDueDate: null,
      installmentCount: 1,
      schedule: [{ dueDate: issueDate, amount: total }],
    };
  }

  const creditDueDate = body.creditDueDate ?? null;
  if (!creditDueDate) {
    throw new BadRequestException({
      error: 'Fecha límite requerida',
      message: 'Ingresa la fecha límite de pago para ventas al crédito.',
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

  let schedule: Array<{ dueDate: string; amount: string }>;
  if (body.installments && body.installments.length > 0) {
    if (body.installmentCount !== undefined && body.installments.length !== body.installmentCount) {
      throw new BadRequestException('La cantidad de cuotas no coincide con el número indicado.');
    }
    try {
      assertInstallmentsSumEqualsTotal(total, body.installments);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'La suma de las cuotas debe coincidir con el total.',
      );
    }
    assertInstallmentDatesWithinRange(body.installments, issueDate, creditDueDate);
    schedule = body.installments.map((item) => ({
      dueDate: item.dueDate,
      amount: Money.fromString(item.amount).toFixed(),
    }));
  } else {
    const count = body.installmentCount ?? 1;
    try {
      schedule = buildInstallmentScheduleByDueDate({
        total,
        count,
        issueDate,
        finalDueDate: creditDueDate,
      }).map((item) => ({ dueDate: item.dueDate, amount: item.amount }));
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'No pudimos calcular el cronograma de cuotas.',
      );
    }
  }

  return {
    creditDueDate,
    installmentCount: schedule.length,
    schedule,
  };
}

async function assignSeriesAndNumber(
  tx: OrganizationTx,
  deps: SalesCreateDependencies,
  tenant: TenantContext,
  body: CreateSaleBody,
): Promise<{
  series: string;
  correlativo: number;
  warnings: SaleNumberWarning[];
}> {
  if (body.origin === 'this_system') {
    const seriesCondition = body.voucherSeriesId
      ? and(
          eq(voucherSeries.id, body.voucherSeriesId),
          eq(voucherSeries.organizationId, tenant.organizationId),
          eq(voucherSeries.voucherType, body.voucherType),
        )
      : and(
          eq(voucherSeries.organizationId, tenant.organizationId),
          eq(voucherSeries.voucherType, body.voucherType),
          eq(voucherSeries.isDefault, true),
          isNull(voucherSeries.validTo),
        );

    const [seriesRow] = await tx
      .select()
      .from(voucherSeries)
      .where(seriesCondition)
      .for('update')
      .limit(1);

    if (!seriesRow) {
      throw new ConflictException(
        'No tienes una serie activa predeterminada para este tipo de comprobante. Configúrala en Configuración → Comprobantes.',
      );
    }
    if (seriesRow.validTo !== null) {
      throw new ConflictException(
        `La serie ${seriesRow.series.trim()} está cerrada y no permite emitir ventas nuevas.`,
      );
    }

    const assignedSeries = seriesRow.series.trim();
    if (seriesRow.numberingMode === 'auto') {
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
      return { series: assignedSeries, correlativo: assignedCorrelativo, warnings: [] };
    }

    if (body.correlativo === undefined) {
      throw new BadRequestException({
        error: 'Número requerido',
        message: 'La serie seleccionada usa numeración manual. Ingresa el número.',
        errors: [{ path: 'correlativo', message: 'Ingresa el número del comprobante.' }],
      });
    }
    const check = await deps.evaluateNumber(
      tx,
      tenant.organizationId,
      body.voucherType,
      assignedSeries,
      body.correlativo,
      seriesRow,
    );
    if (check.isDuplicate) {
      throw new ConflictException(check.blockingError ?? 'Este número ya está registrado.');
    }
    if (body.correlativo > seriesRow.lastUsedCorrelativo) {
      await tx
        .update(voucherSeries)
        .set({
          lastUsedCorrelativo: body.correlativo,
          updatedAt: new Date(),
          updatedBy: tenant.userId,
        })
        .where(eq(voucherSeries.id, seriesRow.id));
    }
    return { series: assignedSeries, correlativo: body.correlativo, warnings: check.warnings };
  }

  if (!body.series || body.correlativo === undefined) {
    throw new BadRequestException(
      'Los comprobantes históricos requieren serie, número y fecha de emisión.',
    );
  }
  const assignedSeries = normalizeSeriesCode(body.series);
  const assignedCorrelativo = body.correlativo;

  const [seriesRow] = await tx
    .select()
    .from(voucherSeries)
    .where(
      and(
        eq(voucherSeries.organizationId, tenant.organizationId),
        eq(voucherSeries.voucherType, body.voucherType),
        eq(voucherSeries.series, assignedSeries),
      ),
    )
    .for('update')
    .limit(1);

  const check = await deps.evaluateNumber(
    tx,
    tenant.organizationId,
    body.voucherType,
    assignedSeries,
    assignedCorrelativo,
    seriesRow,
  );
  if (check.isDuplicate) {
    throw new ConflictException(check.blockingError ?? 'Este número ya está registrado.');
  }

  if (seriesRow && assignedCorrelativo > seriesRow.lastUsedCorrelativo) {
    await tx
      .update(voucherSeries)
      .set({
        lastUsedCorrelativo: assignedCorrelativo,
        updatedAt: new Date(),
        updatedBy: tenant.userId,
      })
      .where(eq(voucherSeries.id, seriesRow.id));
  }

  return { series: assignedSeries, correlativo: assignedCorrelativo, warnings: check.warnings };
}

export async function executeCreateSale(
  deps: SalesCreateDependencies,
  tenant: TenantContext,
  body: CreateSaleBody,
  rawIdempotencyKey?: string,
): Promise<CreateSaleResponse> {
  if (body.origin === 'external' && !tenant.ability.can('create', 'HistoricalSale')) {
    throw new ForbiddenException('Tu perfil no tiene permiso para cargar comprobantes históricos.');
  }

  const idempotencyKey = normalizeOptionalIdempotencyKey(rawIdempotencyKey);
  const today = businessDate();

  try {
    return await withOrganization(deps.database.db, tenant.organizationId, async (tx) => {
      await acquireDomainLock(tx, tenant.organizationId, ADVISORY_LOCK_DOMAIN.SALES_SEQUENCE);

      if (idempotencyKey) {
        const replay = await findSaleReplayByIdempotencyKey(
          tx,
          deps,
          tenant,
          idempotencyKey,
          body,
          today,
        );
        if (replay) {
          return replay;
        }
      }

      const [customer] = await tx
        .select()
        .from(counterparties)
        .where(
          and(
            eq(counterparties.id, body.counterpartyId),
            eq(counterparties.organizationId, tenant.organizationId),
          ),
        )
        .limit(1);

      if (!customer?.isCustomer) {
        throw new BadRequestException({
          error: 'Cliente inválido',
          message: 'Selecciona un cliente válido registrado en tu empresa.',
          errors: [{ path: 'counterpartyId', message: 'Selecciona un cliente válido.' }],
        });
      }
      if (body.origin === 'this_system' && !customer.isActive) {
        throw new BadRequestException({
          error: 'Cliente inactivo',
          message: 'El cliente elegido está desactivado. Actívalo o elige otro cliente.',
          errors: [{ path: 'counterpartyId', message: 'El cliente está desactivado.' }],
        });
      }
      if (body.voucherType === '01' && customer.documentType !== '6') {
        throw new BadRequestException({
          error: 'Cliente sin RUC',
          message: 'Para emitir una factura, el cliente debe tener un RUC válido.',
          errors: [
            {
              path: 'counterpartyId',
              message: 'Para emitir una factura, el cliente debe tener RUC.',
            },
          ],
        });
      }
      if (body.paymentCondition === 'credit' && customer.documentType === '0') {
        throw new BadRequestException({
          error: 'Cliente requerido para crédito',
          message:
            'Para emitir un comprobante al crédito debes seleccionar un cliente identificado con DNI, RUC, carné o pasaporte.',
          errors: [
            {
              path: 'counterpartyId',
              message: 'Elige un cliente identificado para vender al crédito.',
            },
          ],
        });
      }

      const issueDate = body.origin === 'this_system' ? today : (body.issueDate ?? today);
      if (issueDate > today) {
        throw new BadRequestException({
          error: 'Fecha inválida',
          message: `La fecha de emisión (${issueDate}) no puede ser posterior a hoy (${today}).`,
          errors: [{ path: 'issueDate', message: 'La fecha no puede ser futura.' }],
        });
      }

      const igvRate = await resolveIgvRateForDate(tx, tenant.organizationId, issueDate);
      const derived = deriveSaleAmounts({
        amount: body.amount,
        includesIgv: body.includesIgv,
        igvRate,
      });

      let normalizedExchangeRate: string | null = null;
      if (body.currency === 'USD') {
        if (!body.exchangeRate) {
          throw new BadRequestException('Ingresa el tipo de cambio para ventas en dólares.');
        }
        normalizedExchangeRate = parseExchangeRate(body.exchangeRate);
      }

      const totalPen =
        body.currency === 'USD' && normalizedExchangeRate
          ? convertToPen(derived.total, normalizedExchangeRate).toFixed()
          : derived.total;

      if (
        body.origin === 'this_system' &&
        body.voucherType === '03' &&
        customer.documentType === '0'
      ) {
        const thresholds = await loadActiveThresholds(tx, tenant.organizationId, issueDate);
        const boletaCheck = evaluateUnidentifiedBoleta({
          amountPen: totalPen,
          documentType: customer.documentType,
          thresholds,
          issueDate,
        });
        if (!boletaCheck.isAllowed) {
          throw new BadRequestException({
            error: 'Cliente requerido',
            message: `Para boletas desde S/ ${boletaCheck.thresholdAmount} elige o registra un cliente con DNI o RUC.`,
            errors: [
              {
                path: 'counterpartyId',
                message: `Identifica al cliente con DNI o RUC desde S/ ${boletaCheck.thresholdAmount}.`,
              },
            ],
          });
        }
      }

      const installmentsInfo = resolveInstallmentSchedule(body, issueDate, derived.total);
      const numbering = await assignSeriesAndNumber(tx, deps, tenant, body);
      const nextInternalNumber = await deps.nextInternalNumber(tx, tenant.organizationId);
      const sunatStatus =
        body.origin === 'this_system' ? 'not_applicable' : (body.sunatStatus ?? 'accepted');
      const status = sunatStatus === 'voided' ? 'voided' : 'confirmed';

      const [created] = await tx
        .insert(sales)
        .values({
          organizationId: tenant.organizationId,
          internalNumber: nextInternalNumber,
          voucherType: body.voucherType,
          series: numbering.series,
          correlativo: numbering.correlativo,
          issueDate,
          counterpartyId: customer.id,
          currency: body.currency,
          exchangeRate: normalizedExchangeRate,
          subtotal: derived.subtotal,
          discountAmount: derived.discountAmount,
          igvRate: derived.igvRate,
          igvAmount: derived.igvAmount,
          otherTaxesAmount: derived.otherTaxesAmount,
          total: derived.total,
          paymentCondition: body.paymentCondition,
          creditDueDate: installmentsInfo.creditDueDate,
          installmentCount: installmentsInfo.installmentCount,
          status,
          idempotencyKey,
          notes: body.notes ?? null,
          origin: body.origin,
          sunatStatus,
          createdBy: tenant.userId,
        })
        .returning();

      if (!created) {
        throw new Error('Failed to insert sale');
      }

      let createdObligations: PaymentObligation[] = [];
      if (status !== 'voided') {
        const insertedObligations = await tx
          .insert(paymentObligations)
          .values(
            installmentsInfo.schedule.map((item) => ({
              organizationId: tenant.organizationId,
              kind: 'receivable' as const,
              saleId: created.id,
              purchaseId: null,
              dueDate: item.dueDate,
              expectedAmount: item.amount,
              status: 'pending' as const,
              createdBy: tenant.userId,
            })),
          )
          .returning();

        createdObligations = insertedObligations.map((ob) => deps.mapSaleObligationRow(ob, '0.00'));
      }

      const saleDto = deps.mapSaleRow(created, customer, tenant.userName, {
        paidAmount: '0.00',
        paymentStatus:
          status === 'voided'
            ? 'voided'
            : createdObligations.some((ob) => ob.dueDate < today)
              ? 'overdue'
              : 'pending',
      });

      return {
        ...saleDto,
        obligations: createdObligations,
        warnings: numbering.warnings,
      };
    });
  } catch (error) {
    if (isPgUniqueViolation(error)) {
      throw new ConflictException(
        'Ya existe un comprobante registrado con esa serie y número. Revisa el número e inténtalo de nuevo.',
      );
    }
    throw error;
  }
}
