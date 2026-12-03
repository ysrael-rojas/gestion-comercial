import type {
  CollectSaleBody,
  CollectSaleResponse,
  CreatePaymentBody,
  CreatePaymentResponse,
  ListPaymentsQuery,
  ListPaymentsResponse,
  Payment,
  PaymentAllocation,
  PaymentObligation,
  ReversePaymentBody,
  ReversePaymentResponse,
  SellerTodayPaymentStatus,
  SellerTodayResponse,
} from '@gestion-comercial/contract';
import {
  accounts,
  type CounterpartyRow,
  counterparties,
  type LedgerEntryRow,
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
  sales,
  taxRates,
  user,
  voucherSeries,
  withOrganization,
} from '@gestion-comercial/db';
import {
  assertValidCounterpartyDocument,
  businessDate,
  convertToPen,
  DEFAULT_IGV_RATE,
  deriveSaleAmounts,
  evaluateBankingLaw,
  evaluateUnidentifiedBoleta,
  formatVoucherId,
  getCompatibleAccountKinds,
  getEffectivePaymentMethodLabel,
  type LegalThresholdRuleInput,
  Money,
  nextCorrelativo,
  normalizeCounterpartyDocument,
  type PaymentMethod,
  parseExchangeRate,
} from '@gestion-comercial/domain';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { isPgUniqueViolation } from '../config/config.mappers.js';
import {
  PaymentMethodsConfigService,
  pickCompatibleAccount,
} from '../config/payment-methods.service.js';
import { DatabaseService } from '../db/database.service.js';
import { mapLedgerEntryRow } from '../ledger/ledger.service.js';
import { mapSaleRow } from '../sales/sales.service.js';

const UNIDENTIFIED_DOC_NUMBER = '00000000';
const UNIDENTIFIED_LEGAL_NAME = 'Cliente sin identificar';

@Injectable()
export class PaymentsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(PaymentMethodsConfigService)
    private readonly paymentMethodsConfig: PaymentMethodsConfigService,
  ) {}

  async collectSale(
    tenant: TenantContext,
    rawIdempotencyKey: string | undefined,
    body: CollectSaleBody,
  ): Promise<CollectSaleResponse> {
    const idempotencyKey = requireIdempotencyKey(rawIdempotencyKey);
    const today = businessDate();

    if (body.method === '013') {
      throw new BadRequestException(
        'El cobro al fiado en cuotas estará disponible en una próxima actualización.',
      );
    }

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant.organizationId}, 4004))`,
        );

        await this.paymentMethodsConfig.ensureDefaults(tx, tenant.organizationId);

        const existingReplay = await this.findCollectReplayByIdempotencyKey(
          tx,
          tenant.organizationId,
          idempotencyKey,
        );
        if (existingReplay) {
          assertCollectReplayMatches(existingReplay, body);
          return existingReplay;
        }

        const igvRate = await this.resolveIgvRateForDate(tx, today, true);
        const derived = deriveSaleAmounts({
          amount: body.amount,
          includesIgv: body.includesIgv,
          igvRate,
        });

        let normalizedExchangeRate: string | null = null;
        if (body.currency === 'USD') {
          if (!body.exchangeRate) {
            throw new BadRequestException('Ingresa el tipo de cambio para cobros en dólares.');
          }
          normalizedExchangeRate = parseExchangeRate(body.exchangeRate);
        }

        const totalPen =
          body.currency === 'USD' && normalizedExchangeRate
            ? convertToPen(derived.total, normalizedExchangeRate).toFixed()
            : derived.total;

        const [methodConfig] = await tx
          .select()
          .from(paymentMethodConfigs)
          .where(
            and(
              eq(paymentMethodConfigs.organizationId, tenant.organizationId),
              eq(paymentMethodConfigs.method, body.method),
            ),
          )
          .limit(1);

        if (!methodConfig?.isEnabled || methodConfig.method === '013') {
          throw new BadRequestException(
            'La forma de pago elegida no está habilitada en Configuración.',
          );
        }

        const referenceNumber = body.referenceNumber?.trim() || null;
        if (methodConfig.requiresReference && !referenceNumber) {
          throw new BadRequestException({
            error: 'Número de operación requerido',
            message: 'Ingresa el número de operación para esta forma de pago.',
            errors: [{ path: 'referenceNumber', message: 'Ingresa el número de operación.' }],
          });
        }

        const thresholds = await this.loadActiveThresholds(tx, today);
        const bankingResult = evaluateBankingLaw({
          amount: derived.total,
          currency: body.currency,
          method: body.method,
          thresholds,
          issueDate: today,
        });

        if (!bankingResult.isMethodAllowed) {
          const prefix = body.currency === 'USD' ? 'US$' : 'S/';
          throw new BadRequestException({
            error: 'Bancarización obligatoria',
            message: `Para montos desde ${prefix} ${bankingResult.thresholdAmount} el pago debe ir por banco, Yape, Plin o tarjeta.`,
            errors: [
              {
                path: 'method',
                message: 'Elige una forma de pago bancarizada para este monto.',
              },
            ],
          });
        }

        const customer = await this.resolveOrCreateCollectCustomer(tx, tenant, body);

        const boletaCheck = evaluateUnidentifiedBoleta({
          amountPen: totalPen,
          documentType: customer.documentType,
          thresholds,
          issueDate: today,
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

        const account = await this.resolveTargetAccount(
          tx,
          tenant.organizationId,
          body.method,
          body.currency,
          body.accountId,
        );

        const voucherType = customer.documentType === '6' ? '01' : '03';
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

        const nextInternalNumber = await this.nextInternalNumber(tx, tenant.organizationId);
        const voucherNumber = formatVoucherId(assignedSeries, assignedCorrelativo);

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
          throw new Error('Failed to insert collected sale');
        }

        const [createdObligation] = await tx
          .insert(paymentObligations)
          .values({
            organizationId: tenant.organizationId,
            kind: 'receivable',
            saleId: createdSale.id,
            purchaseId: null,
            dueDate: today,
            expectedAmount: derived.total,
            status: 'settled',
            createdBy: tenant.userId,
          })
          .returning();

        if (!createdObligation) {
          throw new Error('Failed to insert payment obligation');
        }

        const [createdPayment] = await tx
          .insert(payments)
          .values({
            organizationId: tenant.organizationId,
            direction: 'in',
            kind: 'sale',
            saleId: createdSale.id,
            purchaseId: null,
            accountId: account.id,
            method: body.method,
            referenceNumber,
            amount: derived.total,
            currency: body.currency,
            exchangeRate: normalizedExchangeRate,
            paymentDate: today,
            status: 'settled',
            idempotencyKey,
            note: body.note?.trim() || null,
            createdBy: tenant.userId,
          })
          .returning();

        if (!createdPayment) {
          throw new Error('Failed to insert payment');
        }

        const [createdAllocation] = await tx
          .insert(paymentAllocations)
          .values({
            organizationId: tenant.organizationId,
            paymentId: createdPayment.id,
            obligationId: createdObligation.id,
            allocatedAmount: derived.total,
          })
          .returning();

        if (!createdAllocation) {
          throw new Error('Failed to insert payment allocation');
        }

        const occurredAt = new Date();
        const [createdLedger] = await tx
          .insert(ledgerEntries)
          .values({
            organizationId: tenant.organizationId,
            accountId: account.id,
            direction: 'in',
            amount: derived.total,
            currency: account.currency.trim(),
            occurredAt,
            businessDate: sql`(${occurredAt.toISOString()}::timestamptz AT TIME ZONE 'America/Lima')::date`,
            sourceType: 'payment',
            sourcePaymentId: createdPayment.id,
            sourceCashSessionId: null,
            sourceAdjustmentId: null,
            idempotencyKey: `payment:${idempotencyKey}`,
            note: `Cobro venta ${voucherNumber}`,
            createdBy: tenant.userId,
          })
          .returning();

        if (!createdLedger) {
          throw new Error('Failed to insert payment ledger entry');
        }

        const methodLabel = getEffectivePaymentMethodLabel(
          createdPayment.method,
          methodConfig.labelOverride,
        );

        return {
          sale: mapSaleRow(createdSale, customer, tenant.userName),
          obligation: mapObligationRow(createdObligation, derived.total),
          payment: mapPaymentRow(createdPayment, account.name, methodLabel, tenant.userName),
          allocation: mapAllocationRow(createdAllocation),
          ledgerEntry: mapLedgerEntryRow(
            createdLedger,
            account.name,
            account.kind,
            tenant.userName,
          ),
        };
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        const replayed = await withOrganization(
          this.database.db,
          tenant.organizationId,
          async (tx) =>
            this.findCollectReplayByIdempotencyKey(tx, tenant.organizationId, idempotencyKey),
        );
        if (replayed) {
          assertCollectReplayMatches(replayed, body);
          return replayed;
        }
      }
      throw error;
    }
  }

  async createPayment(
    tenant: TenantContext,
    rawIdempotencyKey: string | undefined,
    body: CreatePaymentBody,
  ): Promise<CreatePaymentResponse> {
    const idempotencyKey = requireIdempotencyKey(rawIdempotencyKey);
    const today = businessDate();
    const normalizedAmount = Money.fromString(body.amount).toFixed();

    if (body.method === '013') {
      throw new BadRequestException(
        'El cobro al fiado en cuotas estará disponible en una próxima actualización.',
      );
    }

    try {
      return await withOrganization(this.database.db, tenant.organizationId, async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant.organizationId}, 4004))`,
        );

        await this.paymentMethodsConfig.ensureDefaults(tx, tenant.organizationId);

        const existingPaymentReplay = await this.findPaymentReplayByIdempotencyKey(
          tx,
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
          throw new ConflictException(
            'Solo puedes cobrar ventas confirmadas que no estén anuladas.',
          );
        }

        const [methodConfig] = await tx
          .select()
          .from(paymentMethodConfigs)
          .where(
            and(
              eq(paymentMethodConfigs.organizationId, tenant.organizationId),
              eq(paymentMethodConfigs.method, body.method),
            ),
          )
          .limit(1);

        if (!methodConfig?.isEnabled || methodConfig.method === '013') {
          throw new BadRequestException(
            'La forma de pago elegida no está habilitada en Configuración.',
          );
        }

        const referenceNumber = body.referenceNumber?.trim() || null;
        if (methodConfig.requiresReference && !referenceNumber) {
          throw new BadRequestException({
            error: 'Número de operación requerido',
            message: 'Ingresa el número de operación para esta forma de pago.',
            errors: [{ path: 'referenceNumber', message: 'Ingresa el número de operación.' }],
          });
        }

        const saleCurrency = saleRow.currency.trim() === 'USD' ? 'USD' : 'PEN';
        const thresholds = await this.loadActiveThresholds(tx, saleRow.issueDate);
        const bankingCheck = evaluateBankingLaw({
          amount: saleRow.total,
          currency: saleCurrency,
          method: body.method,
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

        let [obligationRow] = await tx
          .select()
          .from(paymentObligations)
          .where(
            and(
              eq(paymentObligations.organizationId, tenant.organizationId),
              eq(paymentObligations.saleId, saleRow.id),
            ),
          )
          .for('update')
          .limit(1);

        if (!obligationRow) {
          const [createdObligation] = await tx
            .insert(paymentObligations)
            .values({
              organizationId: tenant.organizationId,
              kind: 'receivable',
              saleId: saleRow.id,
              purchaseId: null,
              dueDate: saleRow.issueDate,
              expectedAmount: saleRow.total,
              status: 'pending',
              createdBy: tenant.userId,
            })
            .returning();

          if (!createdObligation) {
            throw new Error('Failed to create payment obligation for sale');
          }
          obligationRow = createdObligation;
        }

        const priorSettledAmount = await this.sumSettledAllocationsForObligation(
          tx,
          obligationRow.id,
        );
        const remainingAmount = Money.fromString(obligationRow.expectedAmount).sub(
          Money.fromString(priorSettledAmount),
        );
        const requestedMoney = Money.fromString(normalizedAmount);

        if (requestedMoney.gt(remainingAmount)) {
          throw new ConflictException(
            `El monto (${normalizedAmount}) supera el saldo pendiente (${remainingAmount.toFixed()}) de esta venta.`,
          );
        }

        const account = await this.resolveTargetAccount(
          tx,
          tenant.organizationId,
          body.method,
          saleCurrency,
          body.accountId,
        );

        const [createdPayment] = await tx
          .insert(payments)
          .values({
            organizationId: tenant.organizationId,
            direction: 'in',
            kind: 'sale',
            saleId: saleRow.id,
            purchaseId: null,
            accountId: account.id,
            method: body.method,
            referenceNumber,
            amount: normalizedAmount,
            currency: saleCurrency,
            exchangeRate: saleRow.exchangeRate ?? null,
            paymentDate: today,
            status: 'settled',
            idempotencyKey,
            note: body.note?.trim() || null,
            createdBy: tenant.userId,
          })
          .returning();

        if (!createdPayment) {
          throw new Error('Failed to insert payment');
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
          throw new Error('Failed to insert payment allocation');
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
          throw new Error('Failed to update obligation status');
        }

        const voucherLabel =
          saleRow.series && saleRow.correlativo !== null
            ? formatVoucherId(saleRow.series.trim(), saleRow.correlativo)
            : `Venta #${saleRow.internalNumber}`;

        const occurredAt = new Date();
        const [createdLedger] = await tx
          .insert(ledgerEntries)
          .values({
            organizationId: tenant.organizationId,
            accountId: account.id,
            direction: 'in',
            amount: normalizedAmount,
            currency: account.currency.trim(),
            occurredAt,
            businessDate: sql`(${occurredAt.toISOString()}::timestamptz AT TIME ZONE 'America/Lima')::date`,
            sourceType: 'payment',
            sourcePaymentId: createdPayment.id,
            sourceCashSessionId: null,
            sourceAdjustmentId: null,
            idempotencyKey: `payment:${idempotencyKey}`,
            note: `Cobro venta ${voucherLabel}`,
            createdBy: tenant.userId,
          })
          .returning();

        if (!createdLedger) {
          throw new Error('Failed to insert ledger entry for payment');
        }

        const methodLabel = getEffectivePaymentMethodLabel(
          createdPayment.method,
          methodConfig.labelOverride,
        );

        return {
          payment: mapPaymentRow(createdPayment, account.name, methodLabel, tenant.userName),
          obligation: mapObligationRow(updatedObligation, newSettledMoney.toFixed()),
          allocation: mapAllocationRow(createdAllocation),
          ledgerEntry: mapLedgerEntryRow(
            createdLedger,
            account.name,
            account.kind,
            tenant.userName,
          ),
        };
      });
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        const replayed = await withOrganization(
          this.database.db,
          tenant.organizationId,
          async (tx) =>
            this.findPaymentReplayByIdempotencyKey(tx, tenant.organizationId, idempotencyKey),
        );
        if (replayed) {
          assertCreatePaymentReplayMatches(replayed, body, normalizedAmount);
          return replayed;
        }
      }
      throw error;
    }
  }

  async reversePayment(
    tenant: TenantContext,
    paymentId: string,
    rawIdempotencyKey: string | undefined,
    body: ReversePaymentBody,
  ): Promise<ReversePaymentResponse> {
    const idempotencyKey = requireIdempotencyKey(rawIdempotencyKey);
    const reverseLedgerKey = `reverse:${idempotencyKey}`;

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${tenant.organizationId}, 4004))`,
      );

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
        return this.buildReverseResponse(
          tx,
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
        .where(eq(payments.id, existingPayment.id))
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

      for (const alloc of allocRows) {
        const [obligationRow] = await tx
          .select()
          .from(paymentObligations)
          .where(eq(paymentObligations.id, alloc.obligationId))
          .for('update')
          .limit(1);

        if (!obligationRow) continue;

        const remainingSettled = await this.sumSettledAllocationsForObligation(
          tx,
          obligationRow.id,
        );
        const settledMoney = Money.fromString(remainingSettled);
        const expectedMoney = Money.fromString(obligationRow.expectedAmount);

        const nextStatus = settledMoney.isZero()
          ? 'pending'
          : settledMoney.gte(expectedMoney)
            ? 'settled'
            : 'partial';

        await tx
          .update(paymentObligations)
          .set({ status: nextStatus })
          .where(eq(paymentObligations.id, obligationRow.id));
      }

      const [account] = await tx
        .select()
        .from(accounts)
        .where(eq(accounts.id, existingPayment.accountId))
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

      return this.buildReverseResponse(tx, tenant.organizationId, reversedPayment, counterLedger);
    });
  }

  async listPayments(
    tenant: TenantContext,
    query: ListPaymentsQuery,
  ): Promise<ListPaymentsResponse> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const conditions = [eq(payments.organizationId, tenant.organizationId)];

      if (tenant.role === 'seller') {
        if (query.purchaseId || query.direction === 'out') {
          throw new ForbiddenException('Tu perfil no tiene permiso para ver pagos de compras.');
        }
        conditions.push(eq(payments.createdBy, tenant.userId));
        conditions.push(eq(payments.direction, 'in'));
      }
      if (query.saleId) {
        conditions.push(eq(payments.saleId, query.saleId));
      }
      if (query.purchaseId) {
        conditions.push(eq(payments.purchaseId, query.purchaseId));
      }
      if (query.direction) {
        conditions.push(eq(payments.direction, query.direction));
      }
      if (query.status) {
        conditions.push(eq(payments.status, query.status));
      }

      if (query.cursor) {
        const pipeIdx = query.cursor.lastIndexOf('|');
        if (pipeIdx > 0) {
          const cursorIso = query.cursor.slice(0, pipeIdx);
          const cursorId = query.cursor.slice(pipeIdx + 1);
          const cursorDate = new Date(cursorIso);
          if (!Number.isNaN(cursorDate.getTime()) && cursorId) {
            const cursorClause = or(
              lt(payments.createdAt, cursorDate),
              and(eq(payments.createdAt, cursorDate), lt(payments.id, cursorId)),
            );
            if (cursorClause) {
              conditions.push(cursorClause);
            }
          }
        }
      }

      const rows = await tx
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
        .where(and(...conditions))
        .orderBy(desc(payments.createdAt), desc(payments.id))
        .limit(query.limit + 1);

      const hasMore = rows.length > query.limit;
      const sliced = hasMore ? rows.slice(0, query.limit) : rows;
      const last = sliced[sliced.length - 1]?.payment;
      const nextCursor = hasMore && last ? `${last.createdAt.toISOString()}|${last.id}` : null;

      return {
        items: sliced.map((row) =>
          mapPaymentRow(
            row.payment,
            row.accountName,
            getEffectivePaymentMethodLabel(row.payment.method, row.labelOverride),
            row.createdByName,
          ),
        ),
        nextCursor,
      };
    });
  }

  async getSellerToday(tenant: TenantContext): Promise<SellerTodayResponse> {
    const today = businessDate();
    const asOf = new Date().toISOString();

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const todaySettledPayments = await tx
        .select({
          amount: payments.amount,
          currency: payments.currency,
          exchangeRate: payments.exchangeRate,
        })
        .from(payments)
        .where(
          and(
            eq(payments.organizationId, tenant.organizationId),
            eq(payments.createdBy, tenant.userId),
            eq(payments.direction, 'in'),
            eq(payments.kind, 'sale'),
            eq(payments.status, 'settled'),
            eq(payments.paymentDate, today),
          ),
        );

      let hoyCobre = Money.zero();
      for (const p of todaySettledPayments) {
        const isUsd = p.currency.trim() === 'USD';
        const penAmount =
          isUsd && p.exchangeRate
            ? convertToPen(p.amount, p.exchangeRate)
            : Money.fromString(p.amount);
        hoyCobre = hoyCobre.add(penAmount);
      }

      const todaySalesRows = await tx
        .select({
          sale: sales,
          counterparty: counterparties,
        })
        .from(sales)
        .leftJoin(counterparties, eq(sales.counterpartyId, counterparties.id))
        .where(
          and(
            eq(sales.organizationId, tenant.organizationId),
            eq(sales.createdBy, tenant.userId),
            eq(sales.issueDate, today),
          ),
        )
        .orderBy(desc(sales.createdAt), desc(sales.id));

      const nonVoidedCount = todaySalesRows.filter((r) => r.sale.status !== 'voided').length;
      const recentRows = todaySalesRows.slice(0, 6);
      const saleIds = recentRows.map((r) => r.sale.id);

      const obligationBySale = new Map<string, PaymentObligationRow>();
      const latestPaymentBySale = new Map<
        string,
        { status: 'settled' | 'reversed'; method: PaymentMethod }
      >();
      const configLabelByMethod = new Map<PaymentMethod, string | null>();

      if (saleIds.length > 0) {
        const obs = await tx
          .select()
          .from(paymentObligations)
          .where(
            and(
              eq(paymentObligations.organizationId, tenant.organizationId),
              inArray(paymentObligations.saleId, saleIds),
            ),
          );
        for (const ob of obs) {
          if (ob.saleId) {
            obligationBySale.set(ob.saleId, ob);
          }
        }

        const salePayments = await tx
          .select({
            saleId: payments.saleId,
            status: payments.status,
            method: payments.method,
            createdAt: payments.createdAt,
          })
          .from(payments)
          .where(
            and(
              eq(payments.organizationId, tenant.organizationId),
              inArray(payments.saleId, saleIds),
            ),
          )
          .orderBy(desc(payments.createdAt));

        for (const sp of salePayments) {
          if (sp.saleId && !latestPaymentBySale.has(sp.saleId)) {
            latestPaymentBySale.set(sp.saleId, { status: sp.status, method: sp.method });
          }
        }

        const cfgRows = await tx
          .select({
            method: paymentMethodConfigs.method,
            labelOverride: paymentMethodConfigs.labelOverride,
          })
          .from(paymentMethodConfigs)
          .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId));
        for (const cfg of cfgRows) {
          configLabelByMethod.set(cfg.method, cfg.labelOverride);
        }
      }

      const recentSales = recentRows.map(({ sale, counterparty }) => {
        const trimmedSeries = sale.series ? sale.series.trim() : null;
        const voucherNumber =
          trimmedSeries && sale.correlativo !== null
            ? formatVoucherId(trimmedSeries, sale.correlativo)
            : null;
        const currency: 'PEN' | 'USD' = sale.currency.trim() === 'USD' ? 'USD' : 'PEN';
        const totalPen =
          currency === 'USD' && sale.exchangeRate
            ? convertToPen(sale.total, sale.exchangeRate).toFixed()
            : sale.total;

        const ob = obligationBySale.get(sale.id);
        const latestPay = latestPaymentBySale.get(sale.id);

        let paymentStatus: SellerTodayPaymentStatus = 'pending';
        if (sale.status === 'voided') {
          paymentStatus = 'voided';
        } else if (ob?.status === 'settled') {
          paymentStatus = 'paid';
        } else if (ob?.status === 'partial') {
          paymentStatus = 'partial';
        } else if (latestPay?.status === 'reversed') {
          paymentStatus = 'reversed';
        }

        const customerName =
          counterparty === null || counterparty.documentType === '0'
            ? 'Sin identificar'
            : counterparty.legalName;

        const paymentMethodLabel = latestPay
          ? getEffectivePaymentMethodLabel(
              latestPay.method,
              configLabelByMethod.get(latestPay.method) ?? null,
            )
          : null;

        return {
          id: sale.id,
          voucherType: sale.voucherType,
          voucherNumber,
          customerName,
          total: sale.total,
          currency,
          totalPen,
          status: sale.status,
          paymentStatus,
          paymentMethodLabel,
          createdAt: sale.createdAt.toISOString(),
        };
      });

      return {
        businessDate: today,
        asOf,
        hoyCobrePen: hoyCobre.toFixed(),
        salesCountToday: nonVoidedCount,
        recentSales,
      };
    });
  }

  private async resolveOrCreateCollectCustomer(
    tx: OrganizationTx,
    tenant: TenantContext,
    body: CollectSaleBody,
  ): Promise<CounterpartyRow> {
    if (body.counterpartyId) {
      const [found] = await tx
        .select()
        .from(counterparties)
        .where(
          and(
            eq(counterparties.id, body.counterpartyId),
            eq(counterparties.organizationId, tenant.organizationId),
          ),
        )
        .limit(1);

      if (!found?.isCustomer) {
        throw new BadRequestException({
          error: 'Cliente inválido',
          message: 'Selecciona un cliente válido registrado en tu empresa.',
          errors: [{ path: 'counterpartyId', message: 'Selecciona un cliente válido.' }],
        });
      }
      if (!found.isActive) {
        throw new BadRequestException({
          error: 'Cliente inactivo',
          message: 'El cliente elegido está desactivado. Actívalo o elige otro cliente.',
          errors: [{ path: 'counterpartyId', message: 'El cliente está desactivado.' }],
        });
      }
      return found;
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
        throw new Error('Failed to create inline customer');
      }
      return created;
    }

    // Default: «Cliente sin identificar» (Catálogo 06 código '0')
    const [unidentified] = await tx
      .select()
      .from(counterparties)
      .where(
        and(
          eq(counterparties.organizationId, tenant.organizationId),
          eq(counterparties.documentType, '0'),
          eq(counterparties.documentNumber, UNIDENTIFIED_DOC_NUMBER),
        ),
      )
      .limit(1);

    if (unidentified) {
      if (!unidentified.isCustomer || !unidentified.isActive) {
        const [reactivated] = await tx
          .update(counterparties)
          .set({
            isCustomer: true,
            isActive: true,
            updatedAt: new Date(),
            updatedBy: tenant.userId,
          })
          .where(eq(counterparties.id, unidentified.id))
          .returning();
        if (reactivated) return reactivated;
      }
      return unidentified;
    }

    const [createdUnidentified] = await tx
      .insert(counterparties)
      .values({
        organizationId: tenant.organizationId,
        isCustomer: true,
        isSupplier: false,
        documentType: '0',
        documentNumber: UNIDENTIFIED_DOC_NUMBER,
        legalName: UNIDENTIFIED_LEGAL_NAME,
        paymentTermsDays: 0,
        isActive: true,
        createdBy: tenant.userId,
      })
      .returning();

    if (!createdUnidentified) {
      throw new Error('Failed to create unidentified customer');
    }
    return createdUnidentified;
  }

  private async resolveTargetAccount(
    tx: OrganizationTx,
    organizationId: string,
    method: PaymentMethod,
    currency: 'PEN' | 'USD',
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
          `La cuenta elegida está en ${explicit.currency.trim()} y el cobro es en ${currency}.`,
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
          `Te falta crear tu caja en ${currency} para poder cobrar en efectivo.`,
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
        'No encontramos una tasa de IGV vigente para hoy. Regístrala en Configuración → Impuestos y límites.',
      );
    }
    return rateRow.rate;
  }

  private async nextInternalNumber(tx: OrganizationTx, organizationId: string): Promise<number> {
    const [row] = await tx
      .select({
        maxInternal: sql<string | number>`COALESCE(MAX(${sales.internalNumber}), 0)`,
      })
      .from(sales)
      .where(eq(sales.organizationId, organizationId));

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

  private async findCollectReplayByIdempotencyKey(
    tx: OrganizationTx,
    organizationId: string,
    idempotencyKey: string,
  ): Promise<CollectSaleResponse | null> {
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

    if (!paymentRow?.saleId) {
      return null;
    }

    const [saleJoined] = await tx
      .select({
        sale: sales,
        counterparty: counterparties,
        createdByName: user.name,
      })
      .from(sales)
      .leftJoin(counterparties, eq(sales.counterpartyId, counterparties.id))
      .leftJoin(user, eq(sales.createdBy, user.id))
      .where(eq(sales.id, paymentRow.saleId))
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

    if (!saleJoined || !allocationRow || !obligationRow || !ledgerRow || !accountRow) {
      return null;
    }

    const settledAmount = await this.sumSettledAllocationsForObligation(tx, obligationRow.id);
    const methodLabel = getEffectivePaymentMethodLabel(paymentRow.method, configRow?.labelOverride);
    const authorName = author?.name ?? 'Usuario';

    return {
      sale: mapSaleRow(saleJoined.sale, saleJoined.counterparty, saleJoined.createdByName),
      obligation: mapObligationRow(obligationRow, settledAmount),
      payment: mapPaymentRow(paymentRow, accountRow.name, methodLabel, authorName),
      allocation: mapAllocationRow(allocationRow),
      ledgerEntry: mapLedgerEntryRow(ledgerRow, accountRow.name, accountRow.kind, authorName),
    };
  }

  private async findPaymentReplayByIdempotencyKey(
    tx: OrganizationTx,
    organizationId: string,
    idempotencyKey: string,
  ): Promise<CreatePaymentResponse | null> {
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

    if (!paymentRow) return null;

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

    if (!allocationRow || !obligationRow || !ledgerRow || !accountRow) {
      return null;
    }

    const settledAmount = await this.sumSettledAllocationsForObligation(tx, obligationRow.id);
    const methodLabel = getEffectivePaymentMethodLabel(paymentRow.method, configRow?.labelOverride);
    const authorName = author?.name ?? 'Usuario';

    return {
      payment: mapPaymentRow(paymentRow, accountRow.name, methodLabel, authorName),
      obligation: mapObligationRow(obligationRow, settledAmount),
      allocation: mapAllocationRow(allocationRow),
      ledgerEntry: mapLedgerEntryRow(ledgerRow, accountRow.name, accountRow.kind, authorName),
    };
  }

  private async buildReverseResponse(
    tx: OrganizationTx,
    organizationId: string,
    paymentRow: PaymentRow,
    ledgerRow: LedgerEntryRow,
  ): Promise<ReversePaymentResponse> {
    const [accountRow] = await tx
      .select()
      .from(accounts)
      .where(eq(accounts.id, paymentRow.accountId))
      .limit(1);

    if (!accountRow) {
      throw new NotFoundException('No encontramos la cuenta del cobro.');
    }

    const [allocRow] = await tx
      .select()
      .from(paymentAllocations)
      .where(eq(paymentAllocations.paymentId, paymentRow.id))
      .limit(1);

    const [obligationRow] = allocRow
      ? await tx
          .select()
          .from(paymentObligations)
          .where(eq(paymentObligations.id, allocRow.obligationId))
          .limit(1)
      : [];

    if (!obligationRow) {
      throw new NotFoundException('No encontramos la obligación asociada al cobro.');
    }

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

    const [paymentAuthor] = await tx
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, paymentRow.createdBy))
      .limit(1);

    const [ledgerAuthor] = await tx
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, ledgerRow.createdBy))
      .limit(1);

    const settledAmount = await this.sumSettledAllocationsForObligation(tx, obligationRow.id);
    const methodLabel = getEffectivePaymentMethodLabel(paymentRow.method, configRow?.labelOverride);

    return {
      payment: mapPaymentRow(paymentRow, accountRow.name, methodLabel, paymentAuthor?.name),
      obligation: mapObligationRow(obligationRow, settledAmount),
      ledgerEntry: mapLedgerEntryRow(
        ledgerRow,
        accountRow.name,
        accountRow.kind,
        ledgerAuthor?.name ?? 'Usuario',
      ),
    };
  }
}

export function requireIdempotencyKey(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) {
    throw new BadRequestException('El encabezado Idempotency-Key es obligatorio.');
  }
  return trimmed;
}

function assertCollectReplayMatches(existing: CollectSaleResponse, body: CollectSaleBody): void {
  const sameMethod = existing.payment.method === body.method;
  const sameCurrency = existing.payment.currency === body.currency;
  const sameAmount = body.includesIgv
    ? Money.fromString(existing.payment.amount).equals(Money.fromString(body.amount))
    : true;
  const sameCounterparty =
    body.counterpartyId === undefined || body.counterpartyId === null
      ? true
      : existing.sale.counterpartyId === body.counterpartyId;

  if (!sameMethod || !sameCurrency || !sameAmount || !sameCounterparty) {
    throw new ConflictException(
      'Ya existe otro cobro distinto registrado con la misma clave de idempotencia.',
    );
  }
}

function assertCreatePaymentReplayMatches(
  existing: CreatePaymentResponse,
  body: CreatePaymentBody,
  normalizedAmount: string,
): void {
  const sameSale = existing.payment.saleId === body.saleId;
  const sameMethod = existing.payment.method === body.method;
  const sameAmount = Money.fromString(existing.payment.amount).equals(
    Money.fromString(normalizedAmount),
  );

  if (!sameSale || !sameMethod || !sameAmount) {
    throw new ConflictException(
      'Ya existe otro cobro distinto registrado con la misma clave de idempotencia.',
    );
  }
}

export function mapObligationRow(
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
    saleId: row.saleId ?? null,
    purchaseId: row.purchaseId ?? null,
    dueDate: row.dueDate,
    expectedAmount: expected.toFixed(),
    settledAmount: settled.toFixed(),
    remainingAmount: remaining.lt(Money.zero()) ? '0.00' : remaining.toFixed(),
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
  };
}

export function mapPaymentRow(
  row: PaymentRow,
  accountName: string,
  methodLabel: string,
  createdByName: string | null | undefined,
): Payment {
  return {
    id: row.id,
    organizationId: row.organizationId,
    direction: row.direction,
    kind: row.kind,
    saleId: row.saleId ?? null,
    purchaseId: row.purchaseId ?? null,
    accountId: row.accountId,
    accountName,
    method: row.method,
    methodLabel,
    referenceNumber: row.referenceNumber ?? null,
    amount: Money.fromString(row.amount).toFixed(),
    currency: row.currency.trim() === 'USD' ? 'USD' : 'PEN',
    exchangeRate: row.exchangeRate ?? null,
    paymentDate: row.paymentDate,
    status: row.status,
    note: row.note ?? null,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
    createdByName: createdByName?.trim() || 'Usuario',
  };
}

export function mapAllocationRow(row: PaymentAllocationRow): PaymentAllocation {
  return {
    id: row.id,
    organizationId: row.organizationId,
    paymentId: row.paymentId,
    obligationId: row.obligationId,
    allocatedAmount: Money.fromString(row.allocatedAmount).toFixed(),
    createdAt: row.createdAt.toISOString(),
  };
}
