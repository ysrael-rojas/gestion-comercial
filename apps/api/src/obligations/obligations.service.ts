import type {
  BatchPayObligationsBody,
  BatchPayObligationsResponse,
  ListObligationsQuery,
  ListObligationsResponse,
  ObligationListItem,
  PayObligationBody,
  PayObligationResponse,
} from '@gestion-comercial/contract';
import { paymentObligations, withOrganization } from '@gestion-comercial/db';
import { businessDate, Money } from '@gestion-comercial/domain';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { decodeTypedCursor, encodeTypedCursor, isAfterCursor } from '../common/cursor.js';
import { PaymentMethodsConfigService } from '../config/payment-methods.service.js';
import { DatabaseService } from '../db/database.service.js';
import { PaymentReceiptsService } from '../payment-receipts/payment-receipts.service.js';
import { executeBatchPayObligations } from './obligations-batch-pay.handler.js';
import { hydrateObligationListItems } from './obligations-hydration.helper.js';
import { executePayObligation } from './obligations-pay.handler.js';

@Injectable()
export class ObligationsService {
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
    };
  }

  async listObligations(
    tenant: TenantContext,
    query: ListObligationsQuery,
  ): Promise<ListObligationsResponse> {
    if (query.kind === 'payable' && !tenant.ability.can('read', 'Purchase')) {
      throw new ForbiddenException('Tu perfil no tiene permiso para consultar Por pagar.');
    }

    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const now = new Date();
      const asOf = now.toISOString();
      const today = businessDate(now);

      const obligationRows = await tx
        .select()
        .from(paymentObligations)
        .where(
          and(
            eq(paymentObligations.organizationId, tenant.organizationId),
            eq(paymentObligations.kind, query.kind),
          ),
        )
        .orderBy(asc(paymentObligations.dueDate), asc(paymentObligations.id));

      if (obligationRows.length === 0) {
        return {
          asOf,
          businessDate: today,
          summary: {
            pendingTotalPen: '0.00',
            pendingCount: 0,
            overdueTotalPen: '0.00',
            overdueCount: 0,
          },
          items: [],
          nextCursor: null,
          totalCount: 0,
        };
      }

      const hydrated = await hydrateObligationListItems(
        tx,
        this.paymentReceiptsService,
        tenant.organizationId,
        obligationRows,
        today,
      );

      const visibleItems = hydrated.filter((entry) => {
        if (entry.docStatus === 'voided') {
          return false;
        }
        if (query.kind === 'receivable' && tenant.role === 'seller') {
          return entry.docCreatedBy === tenant.userId;
        }
        return true;
      });

      let pendingTotalPen = Money.zero();
      let pendingCount = 0;
      let overdueTotalPen = Money.zero();
      let overdueCount = 0;

      for (const entry of visibleItems) {
        const remPen = Money.fromString(entry.item.remainingPen);
        if (entry.item.status !== 'settled' && remPen.isPositive()) {
          pendingCount += 1;
          pendingTotalPen = pendingTotalPen.add(remPen);
          if (entry.item.isOverdue) {
            overdueCount += 1;
            overdueTotalPen = overdueTotalPen.add(remPen);
          }
        }
      }

      const normalizedSearch = query.q?.trim().toLowerCase() ?? '';
      let filtered = visibleItems.map((entry) => entry.item);

      if (query.openOnly) {
        filtered = filtered.filter((item) => item.status !== 'settled');
      }
      if (query.status) {
        filtered = filtered.filter((item) => item.status === query.status);
      }
      if (query.overdueOnly) {
        filtered = filtered.filter((item) => item.isOverdue);
      }
      if (query.counterpartyId) {
        filtered = filtered.filter((item) => item.counterpartyId === query.counterpartyId);
      }
      if (normalizedSearch) {
        filtered = filtered.filter(
          (item) =>
            item.counterpartyName.toLowerCase().includes(normalizedSearch) ||
            (item.counterpartyDocument?.toLowerCase().includes(normalizedSearch) ?? false) ||
            item.voucherNumber.toLowerCase().includes(normalizedSearch),
        );
      }

      const sortBy = query.sortBy ?? 'dueDate';
      const sortDir: 'asc' | 'desc' = query.sortDir === 'desc' ? 'desc' : 'asc';
      const sortMul = sortDir === 'desc' ? -1 : 1;

      const getCursorValue = (item: ObligationListItem): string => {
        switch (sortBy) {
          case 'counterpartyName':
            return item.counterpartyName;
          case 'remainingAmount':
            return item.remainingAmount;
          case 'expectedAmount':
            return item.expectedAmount;
          case 'status':
            return item.status;
          default:
            return item.dueDate;
        }
      };

      const comparePrimary = (aVal: string, bVal: string): number => {
        switch (sortBy) {
          case 'counterpartyName':
            return aVal.localeCompare(bVal, 'es');
          case 'remainingAmount':
          case 'expectedAmount': {
            const am = Money.fromString(aVal);
            const bm = Money.fromString(bVal);
            return am.lt(bm) ? -1 : am.gt(bm) ? 1 : 0;
          }
          default:
            return aVal.localeCompare(bVal);
        }
      };

      filtered.sort((a, b) => {
        const cmp = comparePrimary(getCursorValue(a), getCursorValue(b));
        if (cmp !== 0) return cmp * sortMul;
        return a.id.localeCompare(b.id) * sortMul;
      });

      const totalCount = filtered.length;
      const limit = query.limit ?? 25;
      const pageNum = query.page;

      let sliced: ObligationListItem[];
      let hasMore: boolean;

      if (pageNum !== undefined) {
        const offset = (pageNum - 1) * limit;
        sliced = filtered.slice(offset, offset + limit);
        hasMore = offset + sliced.length < totalCount;
      } else {
        const decoded = decodeTypedCursor(query.cursor, sortBy, sortDir, {
          sortBy: 'dueDate',
          sortDir: 'asc',
        });
        if (decoded) {
          filtered = filtered.filter((item) =>
            isAfterCursor(
              comparePrimary(getCursorValue(item), decoded.value),
              item.id,
              decoded.id,
              sortDir,
            ),
          );
        }
        hasMore = filtered.length > limit;
        sliced = hasMore ? filtered.slice(0, limit) : filtered;
      }

      const last = sliced[sliced.length - 1];
      const nextCursor =
        hasMore && last ? encodeTypedCursor(sortBy, sortDir, getCursorValue(last), last.id) : null;

      return {
        asOf,
        businessDate: today,
        summary: {
          pendingTotalPen: pendingTotalPen.toFixed(),
          pendingCount,
          overdueTotalPen: overdueTotalPen.toFixed(),
          overdueCount,
        },
        items: sliced,
        nextCursor,
        totalCount,
      };
    });
  }

  async payObligation(
    tenant: TenantContext,
    obligationId: string,
    rawIdempotencyKey: string | undefined,
    body: PayObligationBody,
  ): Promise<PayObligationResponse> {
    return executePayObligation(this.handlerDeps, tenant, obligationId, rawIdempotencyKey, body);
  }

  async batchPayObligations(
    tenant: TenantContext,
    rawIdempotencyKey: string | undefined,
    body: BatchPayObligationsBody,
  ): Promise<BatchPayObligationsResponse> {
    return executeBatchPayObligations(this.handlerDeps, tenant, rawIdempotencyKey, body);
  }
}
