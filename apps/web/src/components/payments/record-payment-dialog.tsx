'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import {
  businessDate,
  calculateCashChange,
  evaluateBankingLaw,
  getCompatibleAccountKinds,
  type LegalThresholdRuleInput,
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
  Select,
} from '@gestion-comercial/ui-web';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type AccountWithBalance,
  ApiError,
  createPaymentItem,
  fetchAccounts,
  fetchPaymentMethodsConfig,
  type MeResponse,
  type PaymentMethodConfigItem,
  type PaymentReceipt,
  payObligationItem,
  payPurchaseItem,
} from '../../lib/api';
import { queryKeys } from '../../lib/query-keys';
import { PaymentMethodIcon } from './payment-method-icon';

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

interface DraftPart {
  key: string;
  method: PaymentMethod;
  amount: string;
  accountId: string;
  referenceNumber: string;
}

function createKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatMoneyDisplay(amount: string, currency: 'PEN' | 'USD'): string {
  const prefix = currency === 'USD' ? 'US$' : 'S/';
  const parsed = Number.parseFloat(amount);
  if (!Number.isFinite(parsed)) {
    return `${prefix} ${amount}`;
  }
  return `${prefix} ${parsed.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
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
  const canReadAccounts = me.role !== 'seller';
  const today = businessDate();

  const [paymentDate, setPaymentDate] = useState(today);
  const [parts, setParts] = useState<DraftPart[]>([]);
  const [cashTendered, setCashTendered] = useState('');
  const [note, setNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createKey('pay'));
  const [submitError, setSubmitError] = useState<string | null>(null);
  const userTouchedRef = useRef(false);
  const initializedSessionRef = useRef<string | null>(null);

  const methodsQuery = useQuery({
    queryKey: queryKeys.paymentMethodsConfig,
    queryFn: fetchPaymentMethodsConfig,
    enabled: open,
  });

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: () => fetchAccounts(),
    enabled: open && canReadAccounts,
  });

  const activeCurrencyAccounts = useMemo(() => {
    const list = accountsQuery.data?.items ?? [];
    return list.filter((acc) => {
      if (acc.currency !== currency || !acc.isActive) return false;
      if (isOutgoing && me.role === 'cashier' && acc.kind !== 'cash_box') return false;
      return true;
    });
  }, [accountsQuery.data?.items, currency, isOutgoing, me.role]);

  const bankingCheck = useMemo(() => {
    const thresholds: LegalThresholdRuleInput[] = [];
    const bankingPen = methodsQuery.data?.thresholds.bankingLawPen;
    const bankingUsd = methodsQuery.data?.thresholds.bankingLawUsd;
    for (const rule of [bankingPen, bankingUsd]) {
      if (rule) {
        thresholds.push({
          kind: 'banking_law',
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

  const enabledMethods = useMemo(
    () => (methodsQuery.data?.items ?? []).filter((m) => m.isEnabled && m.method !== '013'),
    [methodsQuery.data?.items],
  );

  function compatibleAccountsForMethod(method: PaymentMethod): AccountWithBalance[] {
    const allowed = getCompatibleAccountKinds(method);
    return activeCurrencyAccounts.filter((acc) => allowed.includes(acc.kind));
  }

  function isMethodAvailable(item: PaymentMethodConfigItem): boolean {
    if (bankingCheck.requiresBankingMethod && !item.isBankingLawCompliant) {
      return false;
    }
    if (canReadAccounts) {
      return compatibleAccountsForMethod(item.method).length > 0;
    }
    if (isOutgoing && me.role === 'cashier' && !item.isCash) {
      return false;
    }
    return item.hasCompatibleAccount;
  }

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
        key: createKey('part'),
        method: '008',
        amount: Money.fromString(maxAmount).toFixed(),
        accountId: '',
        referenceNumber: '',
      },
    ]);
    setCashTendered('');
    setNote('');
    setIdempotencyKey(createKey('pay'));
    setSubmitError(null);
  }, [open, documentId, maxAmount, issueDate, today]);

  useEffect(() => {
    if (!open || userTouchedRef.current || enabledMethods.length === 0) return;

    const getCompat = (method: PaymentMethod) => {
      const allowed = getCompatibleAccountKinds(method);
      return activeCurrencyAccounts.filter((acc) => allowed.includes(acc.kind));
    };
    const isAvail = (item: PaymentMethodConfigItem) => {
      if (bankingCheck.requiresBankingMethod && !item.isBankingLawCompliant) return false;
      if (canReadAccounts) return getCompat(item.method).length > 0;
      if (isOutgoing && me.role === 'cashier' && !item.isCash) return false;
      return item.hasCompatibleAccount;
    };

    setParts((prev) => {
      if (prev.length !== 1 || !prev[0]) return prev;
      const current = prev[0];
      const currentMethodItem = enabledMethods.find((m) => m.method === current.method);
      const currentMethodValid = Boolean(currentMethodItem && isAvail(currentMethodItem));
      const currentCompat = getCompat(current.method);
      const needsAccount =
        canReadAccounts &&
        (!current.accountId || !currentCompat.some((acc) => acc.id === current.accountId));

      if (currentMethodValid && !needsAccount) return prev;

      const nextMethodItem =
        (currentMethodValid ? currentMethodItem : undefined) ??
        enabledMethods.find((m) => isAvail(m)) ??
        enabledMethods[0];
      if (!nextMethodItem) return prev;

      const nextCompat = getCompat(nextMethodItem.method);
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
    activeCurrencyAccounts,
    bankingCheck.requiresBankingMethod,
    canReadAccounts,
    isOutgoing,
    me.role,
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
        i === idx
          ? {
              ...row,
              method: nextMethod,
              accountId: compat[0]?.id ?? '',
            }
          : row,
      ),
    );
    setSubmitError(null);
  }

  function handleAddPart() {
    userTouchedRef.current = true;
    const remainingNum = Money.fromString(maxAmount).sub(Money.fromString(partsSum));
    const defaultAmount = remainingNum.isPositive() ? remainingNum.toFixed() : '0.00';
    const firstValid = enabledMethods.find((m) => isMethodAvailable(m)) ?? enabledMethods[0];
    const methodCode: PaymentMethod = firstValid?.method ?? '008';
    setParts((prev) => [
      ...prev,
      {
        key: createKey('part'),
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
        `El total (${formatMoneyDisplay(total.toFixed(), currency)}) supera el saldo pendiente (${formatMoneyDisplay(maxAmount, currency)}).`,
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
              {formatMoneyDisplay(maxAmount, currency)}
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

          {parts.length === 1 && parts[0] ? (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="part-amount-0">Importe ({currency})</Label>
                <Input
                  id="part-amount-0"
                  data-testid="pay-purchase-amount-input"
                  inputMode="decimal"
                  value={parts[0].amount}
                  onChange={(e) => {
                    userTouchedRef.current = true;
                    setParts((prev) =>
                      prev.map((row, i) => (i === 0 ? { ...row, amount: e.target.value } : row)),
                    );
                  }}
                  className="font-mono text-lg font-bold tabular-nums"
                  required
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label>
                    {isOutgoing ? purchasesCopy.paymentMethodLabel : UI_COPY.collect.methodQuestion}
                  </Label>
                  {parts.length < 5 ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="add-payment-part-btn"
                      onClick={handleAddPart}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{copy.addPartButton}</span>
                    </Button>
                  ) : null}
                </div>

                {enabledMethods.every((m) => !isMethodAvailable(m)) ? (
                  <Alert tone="warning" className="space-y-2">
                    <p>{purchasesCopy.noCompatibleAccountHint}</p>
                    {me.role === 'admin' ? (
                      <Link
                        href="/configuracion/cuentas"
                        className="inline-flex min-h-11 items-center rounded-lg border border-amber-800/40 bg-white px-3 py-1.5 text-sm font-semibold text-amber-950 hover:bg-amber-100"
                      >
                        {UI_COPY.collect.goToAccountsButton}
                      </Link>
                    ) : null}
                  </Alert>
                ) : null}

                <div className="grid grid-cols-2 gap-2">
                  {enabledMethods.map((item) => {
                    const available = isMethodAvailable(item);
                    const selected = parts[0]?.method === item.method;
                    return (
                      <button
                        key={item.method}
                        type="button"
                        data-testid={
                          mode === 'purchase'
                            ? `pay-purchase-method-${item.method}`
                            : `detail-collect-method-${item.method}`
                        }
                        disabled={!available}
                        onClick={() => updatePartMethod(0, item.method)}
                        className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm font-semibold transition-colors ${
                          !available
                            ? 'cursor-not-allowed border-border bg-muted text-muted-foreground opacity-60'
                            : selected
                              ? 'cursor-pointer border-primary bg-primary text-primary-foreground'
                              : 'cursor-pointer border-border bg-card text-foreground hover:bg-muted'
                        }`}
                      >
                        <PaymentMethodIcon method={item.method} className="h-4 w-4 shrink-0" />
                        <span className="truncate">{item.effectiveLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {canReadAccounts && compatibleAccountsForMethod(parts[0].method).length > 0 ? (
                <div className="space-y-1.5">
                  <Label htmlFor={mode === 'purchase' ? 'pay-purchase-account' : 'part-account-0'}>
                    {isOutgoing ? purchasesCopy.accountLabel : 'Cuenta destino'}
                  </Label>
                  <Select
                    id={mode === 'purchase' ? 'pay-purchase-account' : 'part-account-0'}
                    data-testid={mode === 'purchase' ? 'pay-purchase-account' : 'part-account-0'}
                    value={parts[0].accountId}
                    onChange={(e) => {
                      userTouchedRef.current = true;
                      setParts((prev) =>
                        prev.map((row, i) =>
                          i === 0 ? { ...row, accountId: e.target.value } : row,
                        ),
                      );
                    }}
                  >
                    {compatibleAccountsForMethod(parts[0].method).map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name} ({formatMoneyDisplay(acc.balance, currency)})
                      </option>
                    ))}
                  </Select>
                </div>
              ) : null}

              {enabledMethods.find((m) => m.method === parts[0]?.method)?.requiresReference ? (
                <div className="space-y-1.5">
                  <Label
                    htmlFor={
                      mode === 'purchase'
                        ? 'pay-purchase-ref'
                        : mode === 'sale'
                          ? 'detail-collect-ref'
                          : 'part-ref-0'
                    }
                  >
                    {purchasesCopy.referenceLabel}
                  </Label>
                  <Input
                    id={
                      mode === 'purchase'
                        ? 'pay-purchase-ref'
                        : mode === 'sale'
                          ? 'detail-collect-ref'
                          : 'part-ref-0'
                    }
                    value={parts[0].referenceNumber}
                    onChange={(e) =>
                      setParts((prev) =>
                        prev.map((row, i) =>
                          i === 0 ? { ...row, referenceNumber: e.target.value } : row,
                        ),
                      )
                    }
                    placeholder={purchasesCopy.referencePlaceholder}
                    required
                  />
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-bold text-foreground">
                  {obligationsCopy.dialogPartsTitle}
                </p>
                {parts.length < 5 ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="add-payment-part-btn"
                    onClick={handleAddPart}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{copy.addPartButton}</span>
                  </Button>
                ) : null}
              </div>

              {parts.map((part, idx) => {
                const availMethods = enabledMethods.filter((m) => isMethodAvailable(m));
                const cfg = enabledMethods.find((m) => m.method === part.method);
                const compat = compatibleAccountsForMethod(part.method);
                return (
                  <div
                    key={part.key}
                    data-testid={`payment-part-row-${idx}`}
                    className="space-y-2.5 rounded-xl border border-border bg-muted/40 p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-muted-foreground uppercase">
                        Medio #{idx + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          userTouchedRef.current = true;
                          setParts((prev) => prev.filter((_, i) => i !== idx));
                        }}
                        className="inline-flex min-h-9 items-center gap-1 rounded px-2 text-xs font-semibold text-destructive hover:bg-destructive/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{copy.removePartButton}</span>
                      </button>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor={`part-method-${idx}`}>Forma de pago</Label>
                        <Select
                          id={`part-method-${idx}`}
                          value={part.method}
                          onChange={(e) => updatePartMethod(idx, e.target.value as PaymentMethod)}
                        >
                          {availMethods.map((m) => (
                            <option key={m.method} value={m.method}>
                              {m.effectiveLabel}
                            </option>
                          ))}
                        </Select>
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor={`part-amount-${idx}`}>Importe ({currency})</Label>
                        <Input
                          id={`part-amount-${idx}`}
                          inputMode="decimal"
                          value={part.amount}
                          onChange={(e) => {
                            userTouchedRef.current = true;
                            setParts((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, amount: e.target.value } : row,
                              ),
                            );
                          }}
                          className="text-right font-mono tabular-nums"
                          required
                        />
                      </div>
                    </div>

                    {canReadAccounts && compat.length > 0 ? (
                      <div className="space-y-1">
                        <Label htmlFor={`part-account-${idx}`}>
                          {isOutgoing ? purchasesCopy.accountLabel : 'Cuenta destino'}
                        </Label>
                        <Select
                          id={`part-account-${idx}`}
                          value={part.accountId}
                          onChange={(e) => {
                            userTouchedRef.current = true;
                            setParts((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, accountId: e.target.value } : row,
                              ),
                            );
                          }}
                        >
                          {compat.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.name}
                            </option>
                          ))}
                        </Select>
                      </div>
                    ) : null}

                    {cfg?.requiresReference ? (
                      <div className="space-y-1">
                        <Label htmlFor={`part-ref-${idx}`}>{purchasesCopy.referenceLabel}</Label>
                        <Input
                          id={`part-ref-${idx}`}
                          value={part.referenceNumber}
                          onChange={(e) =>
                            setParts((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, referenceNumber: e.target.value } : row,
                              ),
                            )
                          }
                          placeholder={purchasesCopy.referencePlaceholder}
                          required
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}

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
                      ? formatMoneyDisplay(cashChangeState.change, currency)
                      : formatMoneyDisplay('0.00', currency)}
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
                      {formatMoneyDisplay(item.allocatedAmount, currency)}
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
              {formatMoneyDisplay(partsSum, currency)}
            </span>
          </div>

          <DialogFooter className="gap-2 sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              data-testid={
                mode === 'purchase' ? 'confirm-pay-purchase-button' : 'detail-collect-submit'
              }
              disabled={mutation.isPending || parts.length === 0}
            >
              {mutation.isPending ? copy.submittingButton : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
