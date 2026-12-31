import type { PaymentReceipt } from '@gestion-comercial/contract';
import { type Currency, Money } from '@gestion-comercial/domain';
import { Document, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer';
import React from 'react';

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

export async function renderPaymentReceiptPdfBuffer(
  receipt: PaymentReceipt,
): Promise<{ buffer: Buffer; fileName: string }> {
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
