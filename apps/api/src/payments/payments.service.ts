import type {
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
  counterparties,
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
  convertToPen,
  formatVoucherId,
  getEffectivePaymentMethodLabel,
  Money,
  type PaymentMethod,
} from '@gestion-comercial/domain';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { PaymentMethodsConfigService } from '../config/payment-methods.service.js';
import { DatabaseService } from '../db/database.service.js';
import { PaymentReceiptsService } from '../payment-receipts/payment-receipts.service.js';
import { executeCreatePayment } from './payments-create.handler.js';
import { executeReversePayment } from './payments-reverse.handler.js';

export { requireIdempotencyKey } from '../common/idempotency.js';

@Injectable()
export class PaymentsService {
  constructor(
    @Inject(DatabaseService) private readonly database: DatabaseService,
    @Inject(PaymentMethodsConfigService)
    private readonly paymentMethodsConfig: PaymentMethodsConfigService,
    @Inject(PaymentReceiptsService)
    private readonly paymentReceiptsService: PaymentReceiptsService,
  ) {}

  private get handlerDeps() {
    return {
      database: this.database,
      paymentMethodsConfig: this.paymentMethodsConfig,
      paymentReceiptsService: this.paymentReceiptsService,
      mapPaymentRow,
      mapObligationRow,
      mapAllocationRow,
    };
  }

  async createPayment(
    tenant: TenantContext,
    rawIdempotencyKey: string | undefined,
    body: CreatePaymentBody,
  ): Promise<CreatePaymentResponse> {
    return executeCreatePayment(this.handlerDeps, tenant, rawIdempotencyKey, body);
  }

  async reversePayment(
    tenant: TenantContext,
    paymentId: string,
    rawIdempotencyKey: string | undefined,
    body: ReversePaymentBody,
  ): Promise<ReversePaymentResponse> {
    return executeReversePayment(this.handlerDeps, tenant, paymentId, rawIdempotencyKey, body);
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
        const [obs, salePayments, cfgRows] = await Promise.all([
          tx
            .select()
            .from(paymentObligations)
            .where(
              and(
                eq(paymentObligations.organizationId, tenant.organizationId),
                inArray(paymentObligations.saleId, saleIds),
              ),
            ),
          tx
            .select({
              saleId: paymentObligations.saleId,
              status: payments.status,
              method: payments.method,
              createdAt: payments.createdAt,
            })
            .from(paymentAllocations)
            .innerJoin(payments, eq(paymentAllocations.paymentId, payments.id))
            .innerJoin(
              paymentObligations,
              eq(paymentAllocations.obligationId, paymentObligations.id),
            )
            .where(
              and(
                eq(payments.organizationId, tenant.organizationId),
                inArray(paymentObligations.saleId, saleIds),
              ),
            )
            .orderBy(desc(payments.createdAt)),
          tx
            .select({
              method: paymentMethodConfigs.method,
              labelOverride: paymentMethodConfigs.labelOverride,
            })
            .from(paymentMethodConfigs)
            .where(eq(paymentMethodConfigs.organizationId, tenant.organizationId)),
        ]);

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
        for (const sp of salePayments) {
          if (sp.saleId && !latestPaymentBySale.has(sp.saleId)) {
            latestPaymentBySale.set(sp.saleId, { status: sp.status, method: sp.method });
          }
        }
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
