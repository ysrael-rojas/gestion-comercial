'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import {
  businessDate,
  calculateCashChange,
  evaluateBankingLaw,
  Money,
  type PaymentMethod,
  previewFifoAllocations,
} from '@gestion-comercial/domain';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@gestion-comercial/ui-web';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  createPaymentItem,
  type MeResponse,
  type PaymentReceipt,
  payObligationItem,
  payPurchaseItem,
} from '../../lib/api';
import { formatMoney } from '../../lib/format';
import { createIdempotencyKey } from '../../lib/idempotency';
import { PaymentPartsEditor } from './payment-parts-editor';
import {
  type DraftPaymentPart,
  usePaymentMethodsAndAccounts,
} from './use-payment-methods-and-accounts';

export type RecordPaymentMode =
  | 'sale'
  | 'purchase'
  | 'obligation_receivable'
  | 'obligation_payable';

export interface RecordPaymentObligationItem {
  id: string;
  installmentNumber: number;
  dueDate: string;
  remainingAmount: string;
}

interface RecordPaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: RecordPaymentMode;
  documentId: string;
  documentLabel: string;
  issueDate: string;
  currency: 'PEN' | 'USD';
  maxAmount: string;
  documentTotal: string;
  obligations?: RecordPaymentObligationItem[];
  me: MeResponse;
  onSuccess: (receipt: PaymentReceipt) => void;
}

export function RecordPaymentDialog({
  open,
  onOpenChange,
  mode,
  documentId,
  documentLabel,
  issueDate,
  currency,
  maxAmount,
  documentTotal,
  obligations,
  me,
  onSuccess,
}: RecordPaymentDialogProps) {
  const copy = UI_COPY.recordPayment;
  const obligationsCopy = UI_COPY.obligations;
  const purchasesCopy = UI_COPY.purchases;
  const isOutgoing = mode === 'purchase' || mode === 'obligation_payable';
  const today = businessDate();

  const [paymentDate, setPaymentDate] = useState(today);
  const [parts, setParts] = useState<DraftPaymentPart[]>([]);
  const [cashTendered, setCashTendered] = useState('');
  const [note, setNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey('pay'));
  const [submitError, setSubmitError] = useState<string | null>(null);
  const userTouchedRef = useRef(false);
  const initializedSessionRef = useRef<string | null>(null);

  const {
    canReadAccounts,
    methodsQuery,
    enabledMethods,
    compatibleAccountsForMethod,
    isMethodAvailable,
  } = usePaymentMethodsAndAccounts({
    open,
    currency,
    isOutgoing,
    me,
    requiresBankingMethod: false,
  });

  const bankingCheck = useMemo(() => {
    const thresholds = [];
    for (const rule of [
      methodsQuery.data?.thresholds.bankingLawPen,
      methodsQuery.data?.thresholds.bankingLawUsd,
    ]) {
      if (rule) {
        thresholds.push({
          kind: 'banking_law' as const,
          amount: rule.amount,
          currency: rule.currency,
          validFrom: rule.validFrom,
          validTo: rule.validTo,
          legalReference: rule.legalReference,
        });
      }
    }
    return evaluateBankingLaw({
      amount: documentTotal,
      currency,
      method: '008',
      thresholds,
      issueDate,
    });
  }, [
    methodsQuery.data?.thresholds.bankingLawPen,
    methodsQuery.data?.thresholds.bankingLawUsd,
    documentTotal,
    currency,
    issueDate,
  ]);

  const effectiveIsMethodAvailable = useMemo(
    () => (item: (typeof enabledMethods)[number]) => {
      if (bankingCheck.requiresBankingMethod && !item.isBankingLawCompliant) {
        return false;
      }
      return isMethodAvailable(item);
    },
    [bankingCheck.requiresBankingMethod, isMethodAvailable],
  );

  useEffect(() => {
    if (!open) {
      initializedSessionRef.current = null;
      return;
    }
    const sessionKey = `${documentId}:${maxAmount}`;
    if (initializedSessionRef.current === sessionKey) {
      return;
    }
    initializedSessionRef.current = sessionKey;
    userTouchedRef.current = false;
    setPaymentDate(today < issueDate ? issueDate : today);
    setParts([
      {
        key: createIdempotencyKey('part'),
        method: '008',
        amount: Money.fromString(maxAmount).toFixed(),
        accountId: '',
        referenceNumber: '',
      },
    ]);
    setCashTendered('');
    setNote('');
    setIdempotencyKey(createIdempotencyKey('pay'));
    setSubmitError(null);
  }, [open, documentId, maxAmount, issueDate, today]);

  useEffect(() => {
    if (!open || userTouchedRef.current || enabledMethods.length === 0) return;

    setParts((prev) => {
      if (prev.length !== 1 || !prev[0]) return prev;
      const current = prev[0];
      const currentMethodItem = enabledMethods.find((m) => m.method === current.method);
      const currentMethodValid = Boolean(
        currentMethodItem && effectiveIsMethodAvailable(currentMethodItem),
      );
      const currentCompat = compatibleAccountsForMethod(current.method);
      const needsAccount =
        canReadAccounts &&
        (!current.accountId || !currentCompat.some((acc) => acc.id === current.accountId));

      if (currentMethodValid && !needsAccount) return prev;

      const nextMethodItem =
        (currentMethodValid ? currentMethodItem : undefined) ??
        enabledMethods.find((m) => effectiveIsMethodAvailable(m)) ??
        enabledMethods[0];
      if (!nextMethodItem) return prev;

      const nextCompat = compatibleAccountsForMethod(nextMethodItem.method);
      const nextAccountId =
        nextCompat.find((acc) => acc.id === current.accountId)?.id ?? nextCompat[0]?.id ?? '';

      if (current.method === nextMethodItem.method && current.accountId === nextAccountId) {
        return prev;
      }

      return [{ ...current, method: nextMethodItem.method, accountId: nextAccountId }];
    });
  }, [
    open,
    enabledMethods,
    canReadAccounts,
    compatibleAccountsForMethod,
    effectiveIsMethodAvailable,
  ]);

  const partsSum = useMemo(() => {
    let total = Money.zero();
    for (const part of parts) {
      try {
        const m = Money.fromString(part.amount.trim());
        if (m.isPositive()) total = total.add(m);
      } catch {
        // ignore intermediate invalid input
      }
    }
    return total.toFixed();
  }, [parts]);

  const cashPartSum = useMemo(() => {
    let total = Money.zero();
    for (const part of parts) {
      if (part.method !== '008') continue;
      try {
        const m = Money.fromString(part.amount.trim());
        if (m.isPositive()) total = total.add(m);
      } catch {
        // ignore invalid draft
      }
    }
    return total;
  }, [parts]);

  const cashChangeState = useMemo(() => {
    const trimmed = cashTendered.trim();
    if (!trimmed || !cashPartSum.isPositive()) {
      return { change: null as string | null, error: null as string | null };
    }
    try {
      const res = calculateCashChange(cashPartSum.toFixed(), trimmed);
      return { change: res.change, error: null };
    } catch (err) {
      return {
        change: null,
        error: err instanceof Error ? err.message : 'Efectivo recibido insuficiente.',
      };
    }
  }, [cashTendered, cashPartSum]);

  const fifoPreview = useMemo(() => {
    if (!obligations || obligations.length <= 1) return [];
    try {
      if (!Money.fromString(partsSum).isPositive()) return [];
      return previewFifoAllocations(partsSum, obligations);
    } catch {
      return [];
    }
  }, [obligations, partsSum]);

  const mutation = useMutation({
    mutationFn: async () => {
      const cleanedParts = parts.map((p) => ({
        method: p.method,
        amount: Money.fromString(p.amount.trim()).toFixed(),
        ...(canReadAccounts && p.accountId ? { accountId: p.accountId } : {}),
        ...(p.referenceNumber.trim() ? { referenceNumber: p.referenceNumber.trim() } : {}),
      }));
      const tenderedValue = cashTendered.trim()
        ? Money.fromString(cashTendered.trim()).toFixed()
        : undefined;
      const trimmedNote = note.trim() || undefined;

      if (mode === 'sale') {
        return createPaymentItem(idempotencyKey, {
          saleId: documentId,
          parts: cleanedParts,
          paymentDate,
          cashTendered: tenderedValue,
          note: trimmedNote,
        });
      }
      if (mode === 'purchase') {
        return payPurchaseItem(documentId, idempotencyKey, {
          parts: cleanedParts,
          paymentDate,
          cashTendered: tenderedValue,
          note: trimmedNote,
        });
      }
      return payObligationItem(documentId, idempotencyKey, {
        parts: cleanedParts,
        paymentDate,
        cashTendered: tenderedValue,
        note: trimmedNote,
      });
    },
    onSuccess: (res) => {
      onOpenChange(false);
      onSuccess(res.receipt);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        setSubmitError(err.message);
      } else {
        setSubmitError(
          'El pago no se guardó. Puedes reintentar tranquilo: no se va a registrar dos veces.',
        );
      }
    },
  });

  function updatePartMethod(idx: number, nextMethod: PaymentMethod) {
    userTouchedRef.current = true;
    const compat = compatibleAccountsForMethod(nextMethod);
    setParts((prev) =>
      prev.map((row, i) =>
        i === idx ? { ...row, method: nextMethod, accountId: compat[0]?.id ?? '' } : row,
      ),
    );
    setSubmitError(null);
  }

  function handleAddPart() {
    userTouchedRef.current = true;
    const remainingNum = Money.fromString(maxAmount).sub(Money.fromString(partsSum));
    const defaultAmount = remainingNum.isPositive() ? remainingNum.toFixed() : '0.00';
    const firstValid =
      enabledMethods.find((m) => effectiveIsMethodAvailable(m)) ?? enabledMethods[0];
    const methodCode: PaymentMethod = firstValid?.method ?? '008';
    setParts((prev) => [
      ...prev,
      {
        key: createIdempotencyKey('part'),
        method: methodCode,
        amount: defaultAmount,
        accountId: compatibleAccountsForMethod(methodCode)[0]?.id ?? '',
        referenceNumber: '',
      },
    ]);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);

    let total = Money.zero();
    for (const part of parts) {
      try {
        const m = Money.fromString(part.amount.trim());
        if (!m.isPositive()) {
          setSubmitError('Cada importe debe ser mayor a cero.');
          return;
        }
        total = total.add(m);
      } catch {
        setSubmitError('Ingresa importes válidos con hasta 2 decimales.');
        return;
      }
      const cfg = enabledMethods.find((item) => item.method === part.method);
      if (cfg?.requiresReference && !part.referenceNumber.trim()) {
        setSubmitError(`Ingresa el número de operación para ${cfg.effectiveLabel}.`);
        return;
      }
    }

    if (total.gt(Money.fromString(maxAmount))) {
      setSubmitError(
        `El total (${formatMoney(total.toFixed(), currency)}) supera el saldo pendiente (${formatMoney(maxAmount, currency)}).`,
      );
      return;
    }

    if (cashChangeState.error) {
      setSubmitError(cashChangeState.error);
      return;
    }

    mutation.mutate();
  }

  const dialogTitle =
    mode === 'sale'
      ? copy.saleTitle
      : mode === 'purchase'
        ? copy.purchaseTitle
        : mode === 'obligation_receivable'
          ? copy.obligationSaleTitle
          : copy.obligationPurchaseTitle;

  const submitLabel =
    mode === 'obligation_receivable'
      ? obligationsCopy.dialogConfirmCollectButton
      : copy.submitButton;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto bg-card sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{dialogTitle}</DialogTitle>
          <DialogDescription>
            {documentLabel} · Pendiente:{' '}
            <strong className="font-mono text-foreground tabular-nums">
              {formatMoney(maxAmount, currency)}
            </strong>
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {submitError ? (
            <Alert tone="error" data-testid="detail-collect-error">
              {submitError}
            </Alert>
          ) : null}

          {bankingCheck.requiresBankingMethod ? (
            <Alert tone="warning">
              {purchasesCopy.bankingLawPrefix}{' '}
              <strong className="font-mono">
                {currency === 'USD' ? 'US$' : 'S/'} {bankingCheck.thresholdAmount}
              </strong>
              : todo pago debe usar banco, Yape, Plin o tarjeta.
            </Alert>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="record-payment-date">{copy.paymentDateLabel}</Label>
            <Input
              id="record-payment-date"
              data-testid="record-payment-date"
              type="date"
              min={issueDate}
              max={today}
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              required
            />
          </div>

          <PaymentPartsEditor
            idPrefix="part"
            currency={currency}
            isOutgoing={isOutgoing}
            me={me}
            canReadAccounts={canReadAccounts}
            enabledMethods={enabledMethods}
            parts={parts}
            bankingLawRequiresBank={bankingCheck.requiresBankingMethod}
            bankingLawThresholdAmount={bankingCheck.thresholdAmount}
            compatibleAccountsForMethod={compatibleAccountsForMethod}
            isMethodAvailable={effectiveIsMethodAvailable}
            onAddPart={handleAddPart}
            onRemovePart={(idx) => {
              userTouchedRef.current = true;
              setParts((prev) => prev.filter((_, i) => i !== idx));
            }}
            onMethodChange={updatePartMethod}
            onAmountChange={(idx, value) => {
              userTouchedRef.current = true;
              setParts((prev) =>
                prev.map((row, i) => (i === idx ? { ...row, amount: value } : row)),
              );
            }}
            onAccountChange={(idx, accountId) => {
              userTouchedRef.current = true;
              setParts((prev) => prev.map((row, i) => (i === idx ? { ...row, accountId } : row)));
            }}
            onReferenceChange={(idx, value) => {
              setParts((prev) =>
                prev.map((row, i) => (i === idx ? { ...row, referenceNumber: value } : row)),
              );
            }}
            addButtonTestId="add-payment-part-btn"
            singleAmountInputId="part-amount-0"
            singleAmountTestId="pay-purchase-amount-input"
            singleMethodTestId={(method) =>
              mode === 'purchase'
                ? `pay-purchase-method-${method}`
                : `detail-collect-method-${method}`
            }
            singleAccountInputId={mode === 'purchase' ? 'pay-purchase-account' : 'part-account-0'}
            singleAccountTestId={mode === 'purchase' ? 'pay-purchase-account' : 'part-account-0'}
            singleRefInputId={
              mode === 'purchase'
                ? 'pay-purchase-ref'
                : mode === 'sale'
                  ? 'detail-collect-ref'
                  : 'part-ref-0'
            }
            partRowTestIdPrefix="payment-part-row"
          />

          {cashPartSum.isPositive() ? (
            <div className="grid gap-3 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-2 sm:items-end">
              <div className="space-y-1">
                <Label htmlFor="cash-tendered-input">{copy.cashTenderedLabel} (opcional)</Label>
                <Input
                  id="cash-tendered-input"
                  data-testid="cash-tendered-input"
                  inputMode="decimal"
                  value={cashTendered}
                  onChange={(e) => setCashTendered(e.target.value)}
                  placeholder={cashPartSum.toFixed()}
                  className="font-mono tabular-nums"
                />
              </div>
              <div className="text-sm">
                <span className="text-muted-foreground">{copy.cashChangeLabel}: </span>
                <strong
                  data-testid="cash-change-display"
                  className={`font-mono tabular-nums ${
                    cashChangeState.error ? 'text-destructive' : 'text-foreground'
                  }`}
                >
                  {cashChangeState.error
                    ? cashChangeState.error
                    : cashChangeState.change
                      ? formatMoney(cashChangeState.change, currency)
                      : formatMoney('0.00', currency)}
                </strong>
              </div>
            </div>
          ) : null}

          {fifoPreview.length > 0 ? (
            <div
              data-testid="fifo-allocation-preview"
              className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3 text-xs"
            >
              <p className="font-bold text-foreground uppercase">{copy.fifoPreviewTitle}</p>
              <ul className="space-y-1">
                {fifoPreview.map((item) => (
                  <li key={item.id} className="flex justify-between gap-2">
                    <span>
                      Cuota {item.installmentNumber} (vence {item.dueDate})
                    </span>
                    <span className="font-mono font-semibold tabular-nums">
                      {formatMoney(item.allocatedAmount, currency)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="space-y-1">
            <Label htmlFor="record-payment-note">{obligationsCopy.dialogNoteLabel}</Label>
            <Input
              id="record-payment-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={obligationsCopy.dialogNotePlaceholder}
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
            <span className="font-semibold text-muted-foreground">{copy.sumLabel}</span>
            <span className="font-mono text-base font-bold text-foreground tabular-nums">
              {formatMoney(partsSum, currency)}
            </span>
          </div>

          <DialogFooter className="gap-2 sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
              className="min-h-11"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              data-testid={
                mode === 'purchase' ? 'confirm-pay-purchase-button' : 'detail-collect-submit'
              }
              disabled={mutation.isPending || parts.length === 0}
              className="min-h-11"
            >
              {mutation.isPending ? copy.submittingButton : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
