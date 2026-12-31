'use client';

import { PAYMENT_STATUS_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Badge, Button } from '@gestion-comercial/ui-web';
import { FileText, RotateCcw } from 'lucide-react';
import type { ObligationPaymentSummary } from '../../lib/api';
import { formatMoney } from '../../lib/format';

export interface ObligationAllocationsListProps {
  allocations: ObligationPaymentSummary[];
  currency: 'PEN' | 'USD';
  canReversePayment: boolean;
  loadingReceiptId: string | null;
  onViewReceipt: (receiptId: string) => void;
  onReverseAllocation: (allocation: ObligationPaymentSummary) => void;
  touchMode?: boolean;
}

export function ObligationAllocationsList({
  allocations,
  currency,
  canReversePayment,
  loadingReceiptId,
  onViewReceipt,
  onReverseAllocation,
  touchMode = false,
}: ObligationAllocationsListProps) {
  if (allocations.length === 0) {
    return null;
  }

  const copy = UI_COPY.obligations;
  const receiptCopy = UI_COPY.paymentReceipt;

  return (
    <div
      className={
        touchMode
          ? 'rounded-lg border border-slate-200 bg-slate-50 p-3'
          : 'rounded-lg border border-slate-200 bg-slate-50/80 p-2.5'
      }
    >
      <p className="mb-1.5 text-xs font-bold tracking-wide text-slate-700 uppercase">
        {copy.allocationsTitle}
      </p>
      <ul className={touchMode ? 'space-y-2 text-xs' : 'space-y-1.5 text-xs'}>
        {allocations.map((alloc) => (
          <li key={alloc.id} className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 space-x-1.5 text-slate-800">
              <span className="font-semibold text-slate-900">{alloc.methodLabel}</span>
              {alloc.receiptNumber ? (
                <Badge variant="neutral" className="font-mono text-xs">
                  {alloc.receiptNumber}
                </Badge>
              ) : null}
              <span>· {alloc.paymentDate}</span>
              {alloc.status === 'reversed' ? (
                <Badge variant="neutral">{PAYMENT_STATUS_LABELS.reversed}</Badge>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`font-mono font-bold tabular-nums ${
                  alloc.status === 'reversed' ? 'text-slate-500 line-through' : 'text-slate-900'
                }`}
              >
                {formatMoney(alloc.allocatedAmount, currency)}
              </span>
              {alloc.receiptId ? (
                <Button
                  type="button"
                  variant="outline"
                  size={touchMode ? 'default' : 'xs'}
                  onClick={() => {
                    if (alloc.receiptId) {
                      onViewReceipt(alloc.receiptId);
                    }
                  }}
                  disabled={loadingReceiptId === alloc.receiptId}
                  className={touchMode ? 'min-h-11 px-3 text-xs' : undefined}
                  data-testid={`view-receipt-${alloc.receiptId}`}
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{receiptCopy.viewReceiptButton}</span>
                </Button>
              ) : null}
              {canReversePayment && alloc.status === 'settled' ? (
                <Button
                  type="button"
                  variant="outline"
                  size={touchMode ? 'default' : 'xs'}
                  onClick={() => onReverseAllocation(alloc)}
                  className={touchMode ? 'min-h-11 px-3 text-xs' : undefined}
                  data-testid="reverse-allocation-btn"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{copy.reverseAllocationButton}</span>
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
