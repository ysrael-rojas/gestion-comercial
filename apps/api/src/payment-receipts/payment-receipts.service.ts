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
import { Document, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer';
import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import React from 'react';
import type { TenantContext } from '../auth/tenant-context.js';
import { DatabaseService } from '../db/database.service.js';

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

const ticketStyles = StyleSheet.create({
  page: {
    paddingTop: 14,
    paddingBottom: 16,
    paddingHorizontal: 12,
    fontFamily: 'Helvetica',
    fontSize: 8.5,
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
  },
  centerHeader: {
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#CBD5E1',
    borderBottomStyle: 'dashed',
    paddingBottom: 8,
    marginBottom: 8,
  },
  orgName: {
    fontSize: 9.5,
    fontFamily: 'Helvetica-Bold',
    textAlign: 'center',
    marginBottom: 2,
  },
  metaText: {
    fontSize: 7.5,
    color: '#475569',
    textAlign: 'center',
  },
  titleBox: {
    alignItems: 'center',
    marginBottom: 8,
  },
  titleText: {
    fontSize: 10,
    fontFamily: 'Helvetica-Bold',
    letterSpacing: 0.4,
  },
  receiptNum: {
    fontSize: 10,
    fontFamily: 'Helvetica-Bold',
    marginTop: 2,
  },
  voidedBanner: {
    marginTop: 4,
    paddingVertical: 2,
    paddingHorizontal: 8,
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#DC2626',
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    color: '#991B1B',
  },
  section: {
    borderBottomWidth: 1,
    borderBottomColor: '#CBD5E1',
    borderBottomStyle: 'dashed',
    paddingBottom: 6,
    marginBottom: 6,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 2.5,
  },
  label: {
    fontSize: 7.5,
    color: '#475569',
  },
  value: {
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    textAlign: 'right',
    flexShrink: 1,
  },
  sectionTitle: {
    fontSize: 7.5,
    fontFamily: 'Helvetica-Bold',
    color: '#334155',
    marginBottom: 3,
    textTransform: 'uppercase',
  },
  subLine: {
    fontSize: 7,
    color: '#64748B',
    marginBottom: 2,
  },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
    marginBottom: 2,
  },
  totalLabel: {
    fontSize: 9.5,
    fontFamily: 'Helvetica-Bold',
  },
  totalValue: {
    fontSize: 9.5,
    fontFamily: 'Helvetica-Bold',
  },
  footer: {
    alignItems: 'center',
    marginTop: 6,
  },
  disclaimer: {
    fontSize: 6.8,
    color: '#64748B',
    textAlign: 'center',
  },
});

function formatMoneyText(amount: string, currency: Currency): string {
  return `${currency === 'USD' ? 'US$' : 'S/'} ${Money.fromString(amount).toFixed()}`;
}

@Injectable()
export class PaymentReceiptsService {
  constructor(@Inject(DatabaseService) private readonly database: DatabaseService) {}

  async issueReceiptInTx(
    tx: OrganizationTx,
    input: IssuePaymentReceiptInput,
  ): Promise<PaymentReceipt> {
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
    const snap = receipt.snapshot;
    const estHeight = Math.max(
      420,
      310 +
        snap.parts.length * 24 +
        snap.allocations.length * 20 +
        (snap.cashTendered ? 28 : 0) +
        (snap.note ? 28 : 0) +
        (receipt.status === 'voided' ? 28 : 0),
    );

    const doc = React.createElement(
      Document,
      { title: `Recibo de pago ${receipt.receiptNumber}` },
      React.createElement(
        Page,
        { size: { width: 226.77, height: estHeight }, style: ticketStyles.page },
        React.createElement(
          View,
          { style: ticketStyles.centerHeader },
          React.createElement(Text, { style: ticketStyles.orgName }, snap.organizationName),
          snap.organizationRuc
            ? React.createElement(
                Text,
                { style: ticketStyles.metaText },
                `RUC ${snap.organizationRuc}`,
              )
            : null,
          snap.organizationAddress
            ? React.createElement(Text, { style: ticketStyles.metaText }, snap.organizationAddress)
            : null,
        ),
        React.createElement(
          View,
          { style: ticketStyles.titleBox },
          React.createElement(Text, { style: ticketStyles.titleText }, 'RECIBO DE PAGO'),
          React.createElement(Text, { style: ticketStyles.receiptNum }, receipt.receiptNumber),
          receipt.status === 'voided'
            ? React.createElement(Text, { style: ticketStyles.voidedBanner }, 'ANULADO')
            : null,
        ),
        React.createElement(
          View,
          { style: ticketStyles.section },
          React.createElement(
            View,
            { style: ticketStyles.row },
            React.createElement(Text, { style: ticketStyles.label }, 'Fecha de pago'),
            React.createElement(Text, { style: ticketStyles.value }, receipt.paymentDate),
          ),
          snap.voucherNumber
            ? React.createElement(
                View,
                { style: ticketStyles.row },
                React.createElement(Text, { style: ticketStyles.label }, 'Documento'),
                React.createElement(Text, { style: ticketStyles.value }, snap.voucherNumber),
              )
            : null,
          snap.counterpartyName
            ? React.createElement(
                View,
                { style: ticketStyles.row },
                React.createElement(
                  Text,
                  { style: ticketStyles.label },
                  receipt.direction === 'out' ? 'Proveedor' : 'Cliente',
                ),
                React.createElement(Text, { style: ticketStyles.value }, snap.counterpartyName),
              )
            : null,
          snap.counterpartyDocument
            ? React.createElement(
                View,
                { style: ticketStyles.row },
                React.createElement(Text, { style: ticketStyles.label }, 'Doc. identidad'),
                React.createElement(Text, { style: ticketStyles.value }, snap.counterpartyDocument),
              )
            : null,
        ),
        React.createElement(
          View,
          { style: ticketStyles.section },
          React.createElement(Text, { style: ticketStyles.sectionTitle }, 'Detalle del pago'),
          ...snap.parts.map((part, idx) =>
            React.createElement(
              View,
              { key: `${part.paymentId}-${idx}` },
              React.createElement(
                View,
                { style: ticketStyles.row },
                React.createElement(Text, { style: ticketStyles.label }, part.methodLabel),
                React.createElement(
                  Text,
                  { style: ticketStyles.value },
                  formatMoneyText(part.amount, receipt.currency),
                ),
              ),
              React.createElement(
                Text,
                { style: ticketStyles.subLine },
                part.referenceNumber
                  ? `${part.accountName} · Op. ${part.referenceNumber}`
                  : part.accountName,
              ),
            ),
          ),
        ),
        snap.allocations.length > 0
          ? React.createElement(
              View,
              { style: ticketStyles.section },
              React.createElement(Text, { style: ticketStyles.sectionTitle }, 'Aplicado a'),
              ...snap.allocations.map((alloc, idx) =>
                React.createElement(
                  View,
                  { key: `${alloc.obligationId}-${idx}`, style: ticketStyles.row },
                  React.createElement(
                    Text,
                    { style: ticketStyles.label },
                    alloc.voucherNumber
                      ? `${alloc.voucherNumber} · C${alloc.installmentNumber}/${alloc.totalInstallments}`
                      : `Cuota ${alloc.installmentNumber}/${alloc.totalInstallments} (${alloc.dueDate})`,
                  ),
                  React.createElement(
                    Text,
                    { style: ticketStyles.value },
                    formatMoneyText(alloc.allocatedAmount, receipt.currency),
                  ),
                ),
              ),
            )
          : null,
        React.createElement(
          View,
          { style: ticketStyles.section },
          React.createElement(
            View,
            { style: ticketStyles.totalRow },
            React.createElement(Text, { style: ticketStyles.totalLabel }, 'Total pagado'),
            React.createElement(
              Text,
              { style: ticketStyles.totalValue },
              formatMoneyText(receipt.totalAmount, receipt.currency),
            ),
          ),
          snap.cashTendered
            ? React.createElement(
                View,
                { style: ticketStyles.row },
                React.createElement(Text, { style: ticketStyles.label }, 'Efectivo recibido'),
                React.createElement(
                  Text,
                  { style: ticketStyles.value },
                  formatMoneyText(snap.cashTendered, receipt.currency),
                ),
              )
            : null,
          snap.cashChange
            ? React.createElement(
                View,
                { style: ticketStyles.row },
                React.createElement(Text, { style: ticketStyles.label }, 'Vuelto'),
                React.createElement(
                  Text,
                  { style: ticketStyles.value },
                  formatMoneyText(snap.cashChange, receipt.currency),
                ),
              )
            : null,
          React.createElement(
            View,
            { style: ticketStyles.row },
            React.createElement(
              Text,
              { style: ticketStyles.label },
              'Saldo pendiente luego del pago',
            ),
            React.createElement(
              Text,
              { style: ticketStyles.value },
              formatMoneyText(snap.remainingBalanceAfter, receipt.currency),
            ),
          ),
        ),
        React.createElement(
          View,
          { style: ticketStyles.footer },
          React.createElement(
            Text,
            { style: ticketStyles.subLine },
            `Registrado por: ${snap.recordedByName}`,
          ),
          snap.note
            ? React.createElement(Text, { style: ticketStyles.subLine }, `Nota: ${snap.note}`)
            : null,
          receipt.status === 'voided' && receipt.voidedReason
            ? React.createElement(
                Text,
                { style: ticketStyles.subLine },
                `Motivo anulación: ${receipt.voidedReason}`,
              )
            : null,
          React.createElement(
            Text,
            { style: ticketStyles.disclaimer },
            'Documento interno de control de pagos. No es comprobante tributario.',
          ),
        ),
      ),
    );

    const buffer = await renderToBuffer(doc);
    return {
      buffer,
      fileName: `recibo-pago-${receipt.receiptNumber}.pdf`,
    };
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
