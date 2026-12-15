import { randomUUID } from 'node:crypto';
import type {
  CreatePaymentBody,
  CreatePaymentResponse,
  ListPaymentsQuery,
  ListPaymentsResponse,
  Payment,
  PaymentAllocation,
  PaymentObligation,
  PaymentReceiptAllocationSnapshot,
  PaymentReceiptPartSnapshot,
  ReversePaymentBody,
  ReversePaymentResponse,
  SellerTodayPaymentStatus,
  SellerTodayResponse,
} from '@gestion-comercial/contract';
import {
  accounts,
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
  evaluateBankingLaw,
  formatVoucherId,
  getCompatibleAccountKinds,
  getEffectivePaymentMethodLabel,
  type LegalThresholdRuleInput,
  Money,
  type PaymentMethod,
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
import { PaymentReceiptsService } from '../payment-receipts/payment-receipts.service.js';

const DOC_SHORT_LABELS: Record<CounterpartyDocumentType, string> = {
  '1': 'DNI',
  '6': 'RUC',
  '4': 'CE',
  '7': 'Pasaporte',
  '0': 'Sin doc.',
};

@Injectable()
export class PaymentsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(PaymentMethodsConfigService)
    private readonly paymentMethodsConfig: PaymentMethodsConfigService,
    @Inject(PaymentReceiptsService)
    private readonly paymentReceiptsService: PaymentReceiptsService,
  ) {}

  async createPayment(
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

        const methodConfigRows = await tx
          .select()
          .from(paymentMethodConfigs)
          .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId));
        const methodConfigMap = new Map(methodConfigRows.map((cfg) => [cfg.method, cfg]));

        const saleCurrency: Currency = saleRow.currency.trim() === 'USD' ? 'USD' : 'PEN';
        const thresholds = await this.loadActiveThresholds(tx, saleRow.issueDate);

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

        let totalRemaining = Money.zero();
        const obStates: Array<{
          row: PaymentObligationRow;
          priorSettled: Money;
          remaining: Money;
        }> = [];

        for (const ob of obligationRows) {
          const priorStr = await this.sumSettledAllocationsForObligation(tx, ob.id);
          const prior = Money.fromString(priorStr);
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
          account: Awaited<ReturnType<PaymentsService['resolveTargetAccount']>>;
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

          const account = await this.resolveTargetAccount(
            tx,
            tenant.organizationId,
            part.method,
            saleCurrency,
            part.accountId,
          );
          const amountMoney = Money.fromString(part.amount);
          if (part.method === '008') {
            cashPartsTotal = cashPartsTotal.add(amountMoney);
          }

          preparedParts.push({
            paymentId: randomUUID(),
            partKey:
              normalizedParts.length === 1 ? idempotencyKey : `${idempotencyKey}:part:${idx}`,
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

        // Compute deterministic FIFO allocation plan across obligations before inserting receipt
        const obRemainingMutable = obStates.map((s) => s.remaining);
        const obDeltaAlloc = obStates.map(() => Money.zero());
        const allocPlan: Array<{
          paymentId: string;
          obligationIndex: number;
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
              obligationIndex: obIdx,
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
              .where(eq(counterparties.id, saleRow.counterpartyId))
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
        const createdReceipt = await this.paymentReceiptsService.issueReceiptInTx(tx, {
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
          if (!obState || !delta || !delta.isPositive()) continue;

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

      if (reversedPayment.receiptId) {
        await this.paymentReceiptsService.voidReceiptInTx(
          tx,
          tenant.organizationId,
          reversedPayment.receiptId,
          reasonText,
        );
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
        const saleMatch = or(
          eq(payments.saleId, query.saleId),
          sql`EXISTS (
            SELECT 1
            FROM ${paymentAllocations} pa
            INNER JOIN ${paymentObligations} po ON po.id = pa.obligation_id
            WHERE pa.payment_id = ${payments.id}
              AND po.organization_id = ${tenant.organizationId}
              AND po.sale_id = ${query.saleId}
          )`,
        );
        if (saleMatch) {
          conditions.push(saleMatch);
        }
      }
      if (query.purchaseId) {
        const purchaseMatch = or(
          eq(payments.purchaseId, query.purchaseId),
          sql`EXISTS (
            SELECT 1
            FROM ${paymentAllocations} pa
            INNER JOIN ${paymentObligations} po ON po.id = pa.obligation_id
            WHERE pa.payment_id = ${payments.id}
              AND po.organization_id = ${tenant.organizationId}
              AND po.purchase_id = ${query.purchaseId}
          )`,
        );
        if (purchaseMatch) {
          conditions.push(purchaseMatch);
        }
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

      const receiptIds = sliced
        .map((r) => r.payment.receiptId)
        .filter((id): id is string => id !== null);
      const receiptNumberMap = await this.paymentReceiptsService.loadReceiptNumbersMap(
        tx,
        tenant.organizationId,
        receiptIds,
      );

      return {
        items: sliced.map((row) =>
          mapPaymentRow(
            row.payment,
            row.accountName,
            getEffectivePaymentMethodLabel(row.payment.method, row.labelOverride),
            row.createdByName,
            row.payment.receiptId ? (receiptNumberMap.get(row.payment.receiptId) ?? null) : null,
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

      const obligationSummaryBySale = new Map<string, { allSettled: boolean; anyPaid: boolean }>();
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
          if (!ob.saleId) continue;
          const prev = obligationSummaryBySale.get(ob.saleId) ?? {
            allSettled: true,
            anyPaid: false,
          };
          obligationSummaryBySale.set(ob.saleId, {
            allSettled: prev.allSettled && ob.status === 'settled',
            anyPaid: prev.anyPaid || ob.status === 'settled' || ob.status === 'partial',
          });
        }

        const salePayments = await tx
          .select({
            saleId: paymentObligations.saleId,
            status: payments.status,
            method: payments.method,
            createdAt: payments.createdAt,
          })
          .from(paymentAllocations)
          .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
          .innerJoin(paymentObligations, eq(paymentAllocations.obligationId, paymentObligations.id))
          .where(
            and(
              eq(payments.organizationId, tenant.organizationId),
              inArray(paymentObligations.saleId, saleIds),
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

        const obSummary = obligationSummaryBySale.get(sale.id);
        const latestPay = latestPaymentBySale.get(sale.id);

        let paymentStatus: SellerTodayPaymentStatus = 'pending';
        if (sale.status === 'voided') {
          paymentStatus = 'voided';
        } else if (obSummary?.allSettled) {
          paymentStatus = 'paid';
        } else if (obSummary?.anyPaid) {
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

  private async findPaymentReplayByIdempotencyKey(
    tx: OrganizationTx,
    organizationId: string,
    idempotencyKey: string,
  ): Promise<CreatePaymentResponse | null> {
    const existingReceipt = await this.paymentReceiptsService.findByIdempotencyKeyInTx(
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
        ? await this.paymentReceiptsService.findByIdInTx(tx, organizationId, firstPayment.receiptId)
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

    if (!obligationRow || !ledgerRow) return null;

    const accountIds = [...new Set(matchingPayments.map((p) => p.accountId))];
    const accountRows = await tx.select().from(accounts).where(inArray(accounts.id, accountIds));
    const accountMap = new Map(accountRows.map((a) => [a.id, a]));

    const configRows = await tx
      .select()
      .from(paymentMethodConfigs)
      .where(eq(paymentMethodConfigs.organizationId, organizationId));
    const configMap = new Map(configRows.map((c) => [c.method, c.labelOverride]));

    const [author] = await tx
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, firstPayment.createdBy))
      .limit(1);
    const authorName = author?.name ?? 'Usuario';

    const mappedPayments = matchingPayments.map((p) => {
      const acc = accountMap.get(p.accountId);
      const methodLabel = getEffectivePaymentMethodLabel(p.method, configMap.get(p.method) ?? null);
      return mapPaymentRow(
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

    const settledAmount = await this.sumSettledAllocationsForObligation(tx, obligationRow.id);

    return {
      payment: firstMappedPayment,
      payments: mappedPayments,
      obligation: mapObligationRow(obligationRow, settledAmount),
      allocation: mapAllocationRow(firstAlloc),
      ledgerEntry: mapLedgerEntryRow(ledgerRow, firstAccount.name, firstAccount.kind, authorName),
      receipt,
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
    const receipt = paymentRow.receiptId
      ? await this.paymentReceiptsService.findByIdInTx(tx, organizationId, paymentRow.receiptId)
      : null;

    return {
      payment: mapPaymentRow(
        paymentRow,
        accountRow.name,
        methodLabel,
        paymentAuthor?.name,
        receipt?.receiptNumber ?? null,
      ),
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
  receiptNumber: string | null = null,
): Payment {
  return {
    id: row.id,
    organizationId: row.organizationId,
    direction: row.direction,
    kind: row.kind,
    saleId: row.saleId ?? null,
    purchaseId: row.purchaseId ?? null,
    counterpartyId: row.counterpartyId ?? null,
    receiptId: row.receiptId ?? null,
    receiptNumber,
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
