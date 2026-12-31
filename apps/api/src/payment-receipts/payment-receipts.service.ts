import {
  type ListPaymentReceiptsQuery,
  type ListPaymentReceiptsResponse,
  type PaymentReceipt,
  type PaymentReceiptAllocationSnapshot,
  type PaymentReceiptPartSnapshot,
  type PaymentReceiptSnapshot,
  PaymentReceiptSnapshotSchema,
} from '@gestion-comercial/contract';
import {
  type OrganizationTx,
  organizations,
  type PaymentReceiptRow,
  paymentReceipts,
  sales,
  withOrganization,
} from '@gestion-comercial/db';
import {
  type Currency,
  formatPaymentReceiptNumber,
  Money,
  type PaymentDirection,
  type VoucherType,
} from '@gestion-comercial/domain';
import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import type { TenantContext } from '../auth/tenant-context.js';
import { ADVISORY_LOCK_DOMAIN, acquireDomainLock } from '../common/advisory-locks.js';
import { DatabaseService } from '../db/database.service.js';
import { renderPaymentReceiptPdfBuffer } from './receipt-pdf.renderer.js';

export interface IssuePaymentReceiptInput {
  organizationId: string;
  direction: PaymentDirection;
  saleId: string | null;
  purchaseId: string | null;
  counterpartyId?: string | null;
  paymentDate: string;
  currency: Currency;
  totalAmount: string;
  voucherType: VoucherType | null;
  voucherNumber: string | null;
  counterpartyName: string | null;
  counterpartyDocument: string | null;
  recordedByName: string;
  cashTendered: string | null;
  cashChange: string | null;
  remainingBalanceAfter: string;
  note: string | null;
  parts: PaymentReceiptPartSnapshot[];
  allocations: PaymentReceiptAllocationSnapshot[];
  idempotencyKey: string;
  createdBy: string;
}

@Injectable()
export class PaymentReceiptsService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async issueReceiptInTx(
    tx: OrganizationTx,
    input: IssuePaymentReceiptInput,
  ): Promise<PaymentReceipt> {
    await acquireDomainLock(tx, input.organizationId, ADVISORY_LOCK_DOMAIN.RECEIPT_SEQUENCE);

    const [seqRow] = await tx
      .select({
        maxSeq: sql<string | number>`COALESCE(MAX(${paymentReceipts.sequenceNumber}), 0)`,
      })
      .from(paymentReceipts)
      .where(eq(paymentReceipts.organizationId, input.organizationId));

    const nextSeq = Number(seqRow?.maxSeq ?? 0) + 1;
    const receiptNumber = formatPaymentReceiptNumber(nextSeq);

    const [org] = await tx
      .select({
        legalName: organizations.legalName,
        tradeName: organizations.tradeName,
        ruc: organizations.ruc,
        address: organizations.address,
      })
      .from(organizations)
      .where(eq(organizations.id, input.organizationId))
      .limit(1);

    const snapshot: PaymentReceiptSnapshot = {
      organizationName: org?.tradeName?.trim() || org?.legalName || 'Mi negocio',
      organizationRuc: org?.ruc ?? '',
      organizationAddress: org?.address ?? null,
      voucherType: input.voucherType,
      voucherNumber: input.voucherNumber,
      counterpartyName: input.counterpartyName,
      counterpartyDocument: input.counterpartyDocument,
      recordedByName: input.recordedByName,
      cashTendered: input.cashTendered,
      cashChange: input.cashChange,
      remainingBalanceAfter: input.remainingBalanceAfter,
      note: input.note,
      parts: input.parts,
      allocations: input.allocations,
    };

    const [created] = await tx
      .insert(paymentReceipts)
      .values({
        organizationId: input.organizationId,
        receiptNumber,
        sequenceNumber: nextSeq,
        direction: input.direction,
        saleId: input.saleId,
        purchaseId: input.purchaseId,
        counterpartyId: input.counterpartyId ?? null,
        paymentDate: input.paymentDate,
        currency: input.currency,
        totalAmount: Money.fromString(input.totalAmount).toFixed(),
        status: 'issued',
        voidedAt: null,
        voidedReason: null,
        snapshotJson: snapshot,
        idempotencyKey: input.idempotencyKey,
        createdBy: input.createdBy,
      })
      .returning();

    if (!created) {
      throw new Error('Failed to insert payment receipt');
    }

    return mapPaymentReceiptRow(created);
  }

  async voidReceiptInTx(
    tx: OrganizationTx,
    organizationId: string,
    receiptId: string,
    reason?: string,
  ): Promise<PaymentReceipt | null> {
    const [existing] = await tx
      .select()
      .from(paymentReceipts)
      .where(
        and(eq(paymentReceipts.id, receiptId), eq(paymentReceipts.organizationId, organizationId)),
      )
      .for('update')
      .limit(1);

    if (!existing) return null;
    if (existing.status === 'voided') {
      return mapPaymentReceiptRow(existing);
    }

    const [updated] = await tx
      .update(paymentReceipts)
      .set({
        status: 'voided',
        voidedAt: new Date(),
        voidedReason: reason?.trim() || null,
      })
      .where(eq(paymentReceipts.id, existing.id))
      .returning();

    return updated ? mapPaymentReceiptRow(updated) : null;
  }

  async findByIdInTx(
    tx: OrganizationTx,
    organizationId: string,
    receiptId: string,
  ): Promise<PaymentReceipt | null> {
    const [row] = await tx
      .select()
      .from(paymentReceipts)
      .where(
        and(eq(paymentReceipts.id, receiptId), eq(paymentReceipts.organizationId, organizationId)),
      )
      .limit(1);

    return row ? mapPaymentReceiptRow(row) : null;
  }

  async findByIdempotencyKeyInTx(
    tx: OrganizationTx,
    organizationId: string,
    idempotencyKey: string,
  ): Promise<PaymentReceipt | null> {
    const [row] = await tx
      .select()
      .from(paymentReceipts)
      .where(
        and(
          eq(paymentReceipts.organizationId, organizationId),
          eq(paymentReceipts.idempotencyKey, idempotencyKey),
        ),
      )
      .limit(1);

    return row ? mapPaymentReceiptRow(row) : null;
  }

  async loadReceiptNumbersMap(
    tx: OrganizationTx,
    organizationId: string,
    receiptIds: string[],
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const uniqueIds = [...new Set(receiptIds)];
    if (uniqueIds.length === 0) return map;

    const rows = await tx
      .select({ id: paymentReceipts.id, receiptNumber: paymentReceipts.receiptNumber })
      .from(paymentReceipts)
      .where(
        and(
          eq(paymentReceipts.organizationId, organizationId),
          inArray(paymentReceipts.id, uniqueIds),
        ),
      );

    for (const r of rows) {
      map.set(r.id, r.receiptNumber);
    }
    return map;
  }

  async list(
    tenant: TenantContext,
    query: ListPaymentReceiptsQuery,
  ): Promise<ListPaymentReceiptsResponse> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      if (tenant.role === 'seller' && (query.direction === 'out' || query.purchaseId)) {
        throw new ForbiddenException('Tu perfil no tiene permiso para ver recibos de compras.');
      }

      const conditions = [eq(paymentReceipts.organizationId, tenant.organizationId)];

      if (tenant.role === 'seller') {
        conditions.push(eq(paymentReceipts.direction, 'in'));
        const sellerOwnFilter = or(
          eq(sales.createdBy, tenant.userId),
          and(sql`${paymentReceipts.saleId} IS NULL`, eq(paymentReceipts.createdBy, tenant.userId)),
        );
        if (sellerOwnFilter) {
          conditions.push(sellerOwnFilter);
        }
      }
      if (query.saleId) {
        conditions.push(eq(paymentReceipts.saleId, query.saleId));
      }
      if (query.purchaseId) {
        conditions.push(eq(paymentReceipts.purchaseId, query.purchaseId));
      }
      if (query.direction) {
        conditions.push(eq(paymentReceipts.direction, query.direction));
      }
      if (query.status) {
        conditions.push(eq(paymentReceipts.status, query.status));
      }

      if (query.cursor) {
        const pipeIdx = query.cursor.lastIndexOf('|');
        if (pipeIdx > 0) {
          const cursorIso = query.cursor.slice(0, pipeIdx);
          const cursorId = query.cursor.slice(pipeIdx + 1);
          const cursorDate = new Date(cursorIso);
          if (!Number.isNaN(cursorDate.getTime()) && cursorId) {
            const cursorClause = or(
              lt(paymentReceipts.createdAt, cursorDate),
              and(eq(paymentReceipts.createdAt, cursorDate), lt(paymentReceipts.id, cursorId)),
            );
            if (cursorClause) {
              conditions.push(cursorClause);
            }
          }
        }
      }

      const rows = await tx
        .select({ receipt: paymentReceipts })
        .from(paymentReceipts)
        .leftJoin(sales, eq(paymentReceipts.saleId, sales.id))
        .where(and(...conditions))
        .orderBy(desc(paymentReceipts.createdAt), desc(paymentReceipts.id))
        .limit(query.limit + 1);

      const hasMore = rows.length > query.limit;
      const sliced = hasMore ? rows.slice(0, query.limit) : rows;
      const last = sliced[sliced.length - 1]?.receipt;
      const nextCursor = hasMore && last ? `${last.createdAt.toISOString()}|${last.id}` : null;

      return {
        items: sliced.map((r) => mapPaymentReceiptRow(r.receipt)),
        nextCursor,
      };
    });
  }

  async getById(tenant: TenantContext, id: string): Promise<PaymentReceipt> {
    return withOrganization(this.database.db, tenant.organizationId, async (tx) => {
      const [row] = await tx
        .select({
          receipt: paymentReceipts,
          saleCreatedBy: sales.createdBy,
        })
        .from(paymentReceipts)
        .leftJoin(sales, eq(paymentReceipts.saleId, sales.id))
        .where(
          and(
            eq(paymentReceipts.id, id),
            eq(paymentReceipts.organizationId, tenant.organizationId),
          ),
        )
        .limit(1);

      if (!row) {
        throw new NotFoundException('No encontramos el recibo de pago solicitado.');
      }

      if (tenant.role === 'seller') {
        const ownsSingleSale = row.receipt.saleId !== null && row.saleCreatedBy === tenant.userId;
        const ownsBatchReceipt =
          row.receipt.saleId === null && row.receipt.createdBy === tenant.userId;
        if (row.receipt.direction === 'out' || (!ownsSingleSale && !ownsBatchReceipt)) {
          throw new ForbiddenException('Solo puedes ver recibos de cobros de tus propias ventas.');
        }
      }

      return mapPaymentReceiptRow(row.receipt);
    });
  }

  async renderPdfBuffer(
    tenant: TenantContext,
    id: string,
  ): Promise<{ buffer: Buffer; fileName: string }> {
    const receipt = await this.getById(tenant, id);
    return renderPaymentReceiptPdfBuffer(receipt);
  }
}

export function mapPaymentReceiptRow(row: PaymentReceiptRow): PaymentReceipt {
  const snapshot = PaymentReceiptSnapshotSchema.parse(row.snapshotJson);
  return {
    id: row.id,
    organizationId: row.organizationId,
    receiptNumber: row.receiptNumber,
    sequenceNumber: row.sequenceNumber,
    direction: row.direction,
    saleId: row.saleId ?? null,
    purchaseId: row.purchaseId ?? null,
    counterpartyId: row.counterpartyId ?? null,
    paymentDate: row.paymentDate,
    currency: row.currency.trim() === 'USD' ? 'USD' : 'PEN',
    totalAmount: Money.fromString(row.totalAmount).toFixed(),
    status: row.status,
    voidedAt: row.voidedAt ? row.voidedAt.toISOString() : null,
    voidedReason: row.voidedReason ?? null,
    snapshot,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
  };
}
