'use client';

import { PAYMENT_RECEIPT_STATUS_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Money } from '@gestion-comercial/domain';
import {
  Alert,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@gestion-comercial/ui-web';
import { Download, Printer } from 'lucide-react';
import { useEffect, useState } from 'react';
import { downloadPaymentReceiptPdf, type PaymentReceipt } from '../../lib/api';
import { formatMoney } from '../../lib/format';

interface PaymentReceiptDialogProps {
  receipt: PaymentReceipt | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function formatMoneyDisplay(amount: string, currency: 'PEN' | 'USD'): string {
  return formatMoney(Money.fromString(amount).toFixed(), currency);
}

export function PaymentReceiptDialog({ receipt, open, onOpenChange }: PaymentReceiptDialogProps) {
  const copy = UI_COPY.paymentReceipt;
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const receiptId = receipt?.id ?? null;

  useEffect(() => {
    if (!open || receiptId !== null) {
      setDownloadError(null);
    }
  }, [open, receiptId]);

  if (!receipt) {
    return null;
  }

  const snap = receipt.snapshot;
  const isOutgoing = receipt.direction === 'out';

  async function handleDownloadPdf() {
    if (!receipt) return;
    setDownloadError(null);
    setDownloading(true);
    try {
      await downloadPaymentReceiptPdf(receipt.id, `recibo-pago-${receipt.receiptNumber}.pdf`);
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'No pudimos descargar el PDF.');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="max-h-[92vh] overflow-y-auto bg-card sm:max-w-md"
      >
        <DialogHeader className="print:hidden">
          <DialogTitle>
            {copy.title} {receipt.receiptNumber}
          </DialogTitle>
        </DialogHeader>

        {downloadError ? (
          <Alert tone="error" className="print:hidden">
            {downloadError}
          </Alert>
        ) : null}

        <div
          data-print-receipt="true"
          data-testid="payment-receipt-dialog"
          className="mx-auto w-full max-w-[320px] space-y-3 rounded-lg border border-border bg-white p-4 text-xs text-slate-900"
        >
          <div className="border-b border-dashed border-slate-300 pb-3 text-center">
            <p className="text-sm font-bold text-slate-950">{snap.organizationName}</p>
            {snap.organizationRuc ? (
              <p className="font-mono text-[11px] text-slate-600 tabular-nums">
                RUC {snap.organizationRuc}
              </p>
            ) : null}
            {snap.organizationAddress ? (
              <p className="text-[11px] text-slate-600">{snap.organizationAddress}</p>
            ) : null}
          </div>

          <div className="space-y-1 text-center">
            <p className="text-xs font-bold tracking-wider uppercase">{copy.title}</p>
            <p
              data-testid="payment-receipt-number"
              className="font-mono text-base font-bold text-slate-950 tabular-nums"
            >
              {receipt.receiptNumber}
            </p>
            {receipt.status === 'voided' ? (
              <div className="pt-1">
                <Badge variant="destructive" data-testid="payment-receipt-voided-badge">
                  {copy.voidedBadge} · {PAYMENT_RECEIPT_STATUS_LABELS.voided}
                </Badge>
              </div>
            ) : null}
          </div>

          <dl className="space-y-1 border-y border-dashed border-slate-300 py-2.5">
            <div className="flex justify-between gap-2">
              <dt className="text-slate-600">{copy.paymentDateLabel}</dt>
              <dd className="font-mono font-semibold tabular-nums">{receipt.paymentDate}</dd>
            </div>
            {snap.voucherNumber ? (
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600">{copy.voucherLabel}</dt>
                <dd className="font-mono font-semibold tabular-nums">{snap.voucherNumber}</dd>
              </div>
            ) : null}
            {snap.counterpartyName ? (
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600">
                  {isOutgoing ? copy.supplierLabel : copy.customerLabel}
                </dt>
                <dd className="text-right font-semibold">{snap.counterpartyName}</dd>
              </div>
            ) : null}
            {snap.counterpartyDocument ? (
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600">Documento</dt>
                <dd className="font-mono tabular-nums">{snap.counterpartyDocument}</dd>
              </div>
            ) : null}
          </dl>

          <div className="space-y-1.5 border-b border-dashed border-slate-300 pb-2.5">
            <p className="text-[11px] font-bold tracking-wide text-slate-700 uppercase">
              {copy.methodsSectionTitle}
            </p>
            <ul className="space-y-1.5">
              {snap.parts.map((part) => (
                <li key={part.paymentId} className="space-y-0.5">
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold">{part.methodLabel}</span>
                    <span className="font-mono font-bold tabular-nums">
                      {formatMoneyDisplay(part.amount, receipt.currency)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    {part.accountName}
                    {part.referenceNumber ? ` · Op. ${part.referenceNumber}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          </div>

          {snap.allocations.length > 0 ? (
            <div className="space-y-1 border-b border-dashed border-slate-300 pb-2.5">
              <p className="text-[11px] font-bold tracking-wide text-slate-700 uppercase">
                {copy.allocationsSectionTitle}
              </p>
              <ul className="space-y-1">
                {snap.allocations.map((alloc) => (
                  <li key={alloc.obligationId} className="flex justify-between gap-2 text-[11px]">
                    <span>
                      {alloc.voucherNumber
                        ? `${alloc.voucherNumber} · Cuota ${alloc.installmentNumber}/${alloc.totalInstallments} (${alloc.dueDate})`
                        : `Cuota ${alloc.installmentNumber}/${alloc.totalInstallments} (${alloc.dueDate})`}
                    </span>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatMoneyDisplay(alloc.allocatedAmount, receipt.currency)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <dl className="space-y-1 border-b border-dashed border-slate-300 pb-2.5">
            <div className="flex justify-between gap-2 text-sm font-bold text-slate-950">
              <dt>{copy.totalPaidLabel}</dt>
              <dd className="font-mono tabular-nums">
                {formatMoneyDisplay(receipt.totalAmount, receipt.currency)}
              </dd>
            </div>
            {snap.cashTendered ? (
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600">{copy.cashTenderedLabel}</dt>
                <dd className="font-mono tabular-nums">
                  {formatMoneyDisplay(snap.cashTendered, receipt.currency)}
                </dd>
              </div>
            ) : null}
            {snap.cashChange ? (
              <div className="flex justify-between gap-2">
                <dt className="text-slate-600">{copy.cashChangeLabel}</dt>
                <dd className="font-mono font-semibold tabular-nums">
                  {formatMoneyDisplay(snap.cashChange, receipt.currency)}
                </dd>
              </div>
            ) : null}
            <div className="flex justify-between gap-2">
              <dt className="text-slate-600">{copy.remainingAfterLabel}</dt>
              <dd className="font-mono font-semibold tabular-nums">
                {formatMoneyDisplay(snap.remainingBalanceAfter, receipt.currency)}
              </dd>
            </div>
          </dl>

          <div className="space-y-1 text-center text-[11px] text-slate-600">
            <p>
              {copy.recordedByLabel}:{' '}
              <strong className="text-slate-800">{snap.recordedByName}</strong>
            </p>
            {snap.note ? (
              <p>
                {copy.noteLabel}: {snap.note}
              </p>
            ) : null}
            {receipt.status === 'voided' && receipt.voidedReason ? (
              <p className="text-rose-700">Motivo anulación: {receipt.voidedReason}</p>
            ) : null}
            <p className="pt-1 text-[10px] text-slate-500">{copy.footerDisclaimer}</p>
          </div>
        </div>

        <DialogFooter className="gap-2 print:hidden sm:justify-between">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              data-testid="print-receipt-button"
              onClick={() => window.print()}
              className="min-h-11"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              <span>{copy.printThermalButton}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              data-testid="download-receipt-pdf-button"
              onClick={handleDownloadPdf}
              disabled={downloading}
              className="min-h-11"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{downloading ? 'Descargando...' : copy.downloadPdfButton}</span>
            </Button>
          </div>
          <Button type="button" onClick={() => onOpenChange(false)} className="min-h-11">
            {copy.closeButton}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
