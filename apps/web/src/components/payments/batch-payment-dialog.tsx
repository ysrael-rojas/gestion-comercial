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
  Badge,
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
import { Layers, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  type AccountWithBalance,
  ApiError,
  batchPayObligationsItem,
  fetchAccounts,
  fetchObligations,
  fetchPaymentMethodsConfig,
  type MeResponse,
  type PaymentMethodConfigItem,
  type PaymentReceipt,
} from '../../lib/api';
import { queryKeys } from '../../lib/query-keys';
import { PaymentMethodIcon } from './payment-method-icon';

interface BatchPaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: 'receivable' | 'payable';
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

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `batch-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function createKey(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function formatMoneyDisplay(amount: string, currency: 'PEN' | 'USD'): string {
  const prefix = currency === 'USD' ? 'US$' : 'S/';
  const normalized = Money.fromString(amount).toFixed();
  const parsed = Number.parseFloat(normalized);
  if (!Number.isFinite(parsed)) {
    return `${prefix} ${normalized}`;
  }
  return `${prefix} ${parsed.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function BatchPaymentDialog({
  open,
  onOpenChange,
  kind,
  me,
  onSuccess,
}: BatchPaymentDialogProps) {
  const copy = UI_COPY.batchPayment;
  const recordCopy = UI_COPY.recordPayment;
  const purchasesCopy = UI_COPY.purchases;
  const obligationsCopy = UI_COPY.obligations;

  const isOutgoing = kind === 'payable';
  const canReadAccounts = me.role !== 'seller';
  const today = businessDate();

  const [selectedCounterpartyId, setSelectedCounterpartyId] = useState('');
  const [selectedCurrency, setSelectedCurrency] = useState<'PEN' | 'USD'>('PEN');
  const [allocationMode, setAllocationMode] = useState<'fifo' | 'manual'>('fifo');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [manualAmounts, setManualAmounts] = useState<Record<string, string>>({});
  const [paymentDate, setPaymentDate] = useState(today);
  const [parts, setParts] = useState<DraftPart[]>([]);
  const [cashTendered, setCashTendered] = useState('');
  const [note, setNote] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey());
  const userTouchedPartsRef = useRef(false);
  const initializedSelectionRef = useRef<string | null>(null);

  const openObligationsQuery = useQuery({
    queryKey: [...queryKeys.obligations, 'batch-candidates', kind],
    queryFn: () => fetchObligations({ kind, openOnly: 'true', limit: 100 }),
    enabled: open,
  });

  const methodsQuery = useQuery({
    queryKey: queryKeys.paymentMethodsConfig,
    queryFn: fetchPaymentMethodsConfig,
    enabled: open,
  });

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: fetchAccounts,
    enabled: open && canReadAccounts,
  });

  const openItems = useMemo(() => {
    const items = openObligationsQuery.data?.items ?? [];
    return items
      .filter(
        (item) =>
          item.status !== 'settled' &&
          item.counterpartyId !== null &&
          Money.fromString(item.remainingAmount).isPositive(),
      )
      .sort((a, b) => {
        if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        if (a.issueDate !== b.issueDate) return a.issueDate.localeCompare(b.issueDate);
        if (a.voucherNumber !== b.voucherNumber) {
          return a.voucherNumber.localeCompare(b.voucherNumber);
        }
        if (a.installmentNumber !== b.installmentNumber) {
          return a.installmentNumber - b.installmentNumber;
        }
        return a.id.localeCompare(b.id);
      });
  }, [openObligationsQuery.data?.items]);

  const counterpartiesWithBalance = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        name: string;
        doc: string | null;
        count: number;
        currencies: Set<'PEN' | 'USD'>;
      }
    >();
    for (const item of openItems) {
      if (!item.counterpartyId) continue;
      const existing = map.get(item.counterpartyId);
      if (existing) {
        existing.count += 1;
        existing.currencies.add(item.currency);
      } else {
        map.set(item.counterpartyId, {
          id: item.counterpartyId,
          name: item.counterpartyName,
          doc: item.counterpartyDocument,
          count: 1,
          currencies: new Set([item.currency]),
        });
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [openItems]);

  const availableCurrenciesForCounterparty = useMemo(() => {
    const entry = counterpartiesWithBalance.find((c) => c.id === selectedCounterpartyId);
    return entry ? [...entry.currencies] : [];
  }, [counterpartiesWithBalance, selectedCounterpartyId]);

  const counterpartyItems = useMemo(
    () =>
      openItems.filter(
        (item) =>
          item.counterpartyId === selectedCounterpartyId && item.currency === selectedCurrency,
      ),
    [openItems, selectedCounterpartyId, selectedCurrency],
  );

  // Initialize dialog state on open
  useEffect(() => {
    if (!open) {
      initializedSelectionRef.current = null;
      return;
    }
    userTouchedPartsRef.current = false;
    setAllocationMode('fifo');
    setPaymentDate(today);
    setCashTendered('');
    setNote('');
    setSubmitError(null);
    setIdempotencyKey(createIdempotencyKey());
  }, [open, today]);

  // Auto-select first counterparty when candidates load
  useEffect(() => {
    if (!open) return;
    if (counterpartiesWithBalance.length === 0) {
      setSelectedCounterpartyId('');
      return;
    }
    const stillExists = counterpartiesWithBalance.some((c) => c.id === selectedCounterpartyId);
    if (!stillExists && counterpartiesWithBalance[0]) {
      setSelectedCounterpartyId(counterpartiesWithBalance[0].id);
    }
  }, [open, counterpartiesWithBalance, selectedCounterpartyId]);

  // Ensure selectedCurrency matches available currencies for counterparty
  useEffect(() => {
    if (!open || availableCurrenciesForCounterparty.length === 0) return;
    if (!availableCurrenciesForCounterparty.includes(selectedCurrency)) {
      const first = availableCurrenciesForCounterparty[0];
      if (first) setSelectedCurrency(first);
    }
  }, [open, availableCurrenciesForCounterparty, selectedCurrency]);

  // Sync selected obligations & default manual amounts only when selection key changes
  // (avoids wiping user edits on background TanStack Query refetches).
  useEffect(() => {
    if (!open || !selectedCounterpartyId || counterpartyItems.length === 0) return;
    const selectionKey = `${selectedCounterpartyId}:${selectedCurrency}`;
    if (initializedSelectionRef.current === selectionKey) return;
    initializedSelectionRef.current = selectionKey;

    const ids = counterpartyItems.map((i) => i.id);
    setSelectedIds(ids);
    const nextManual: Record<string, string> = {};
    let total = Money.zero();
    for (const item of counterpartyItems) {
      nextManual[item.id] = item.remainingAmount;
      total = total.add(Money.fromString(item.remainingAmount));
    }
    setManualAmounts(nextManual);
    userTouchedPartsRef.current = false;
    setParts([
      {
        key: createKey('batch-part'),
        method: '008',
        amount: total.toFixed(),
        accountId: '',
        referenceNumber: '',
      },
    ]);
  }, [open, selectedCounterpartyId, selectedCurrency, counterpartyItems]);

  const selectedItems = useMemo(
    () => counterpartyItems.filter((item) => selectedIds.includes(item.id)),
    [counterpartyItems, selectedIds],
  );

  const selectedRemainingTotal = useMemo(() => {
    let total = Money.zero();
    for (const item of selectedItems) {
      total = total.add(Money.fromString(item.remainingAmount));
    }
    return total;
  }, [selectedItems]);

  const manualAssignedTotal = useMemo(() => {
    let total = Money.zero();
    for (const item of selectedItems) {
      const raw = (manualAmounts[item.id] ?? '').trim();
      if (!raw) continue;
      try {
        const m = Money.fromString(raw);
        if (m.isPositive()) total = total.add(m);
      } catch {
        // ignore intermediate invalid input
      }
    }
    return total;
  }, [selectedItems, manualAmounts]);

  const latestSelectedIssueDate = useMemo(() => {
    let latest = '';
    for (const item of selectedItems) {
      if (!latest || item.issueDate > latest) {
        latest = item.issueDate;
      }
    }
    return latest || today;
  }, [selectedItems, today]);

  useEffect(() => {
    if (paymentDate < latestSelectedIssueDate) {
      setPaymentDate(latestSelectedIssueDate);
    }
  }, [latestSelectedIssueDate, paymentDate]);

  // Sync single-part amount when in manual mode or when toggling checkboxes before editing parts
  useEffect(() => {
    if (!open) return;
    if (allocationMode === 'manual') {
      setParts((prev) => {
        if (prev.length !== 1 || !prev[0]) return prev;
        return [{ ...prev[0], amount: manualAssignedTotal.toFixed() }];
      });
    } else if (!userTouchedPartsRef.current) {
      setParts((prev) => {
        if (prev.length !== 1 || !prev[0]) return prev;
        return [{ ...prev[0], amount: selectedRemainingTotal.toFixed() }];
      });
    }
  }, [open, allocationMode, manualAssignedTotal, selectedRemainingTotal]);

  const enabledMethods = useMemo(
    () =>
      (methodsQuery.data?.items ?? [])
        .filter((item) => item.isEnabled && !item.isCreditDeferred)
        .sort((a, b) => a.displayOrder - b.displayOrder),
    [methodsQuery.data?.items],
  );

  const activeCurrencyAccounts = useMemo<AccountWithBalance[]>(
    () =>
      (accountsQuery.data?.items ?? []).filter(
        (acc) => acc.isActive && acc.currency.trim() === selectedCurrency,
      ),
    [accountsQuery.data?.items, selectedCurrency],
  );

  const partsSum = useMemo(() => {
    let total = Money.zero();
    for (const p of parts) {
      try {
        const m = Money.fromString(p.amount.trim());
        if (m.isPositive()) total = total.add(m);
      } catch {
        // ignore invalid input
      }
    }
    return total.toFixed();
  }, [parts]);

  // Ley 28194 applies if total payment >= threshold OR any selected document total >= threshold
  const bankingCheck = useMemo(() => {
    const thresholds: LegalThresholdRuleInput[] = [];
    if (methodsQuery.data?.thresholds.bankingLawPen) {
      thresholds.push(methodsQuery.data.thresholds.bankingLawPen);
    }
    if (methodsQuery.data?.thresholds.bankingLawUsd) {
      thresholds.push(methodsQuery.data.thresholds.bankingLawUsd);
    }
    const totalCheck = evaluateBankingLaw({
      amount: partsSum || '0.00',
      currency: selectedCurrency,
      method: '008',
      thresholds,
      issueDate: paymentDate || today,
    });
    if (totalCheck.requiresBankingMethod) {
      return totalCheck;
    }
    for (const item of selectedItems) {
      const docCheck = evaluateBankingLaw({
        amount: item.documentTotal,
        currency: selectedCurrency,
        method: '008',
        thresholds,
        issueDate: item.issueDate,
      });
      if (docCheck.requiresBankingMethod) {
        return docCheck;
      }
    }
    return totalCheck;
  }, [
    methodsQuery.data?.thresholds,
    partsSum,
    selectedCurrency,
    paymentDate,
    today,
    selectedItems,
  ]);

  function compatibleAccountsForMethod(method: PaymentMethod): AccountWithBalance[] {
    const allowed = getCompatibleAccountKinds(method);
    const filtered = activeCurrencyAccounts.filter((acc) => allowed.includes(acc.kind));
    if (isOutgoing && me.role === 'cashier') {
      return filtered.filter((acc) => acc.kind === 'cash_box');
    }
    return filtered;
  }

  function isMethodAvailable(item: PaymentMethodConfigItem): boolean {
    if (bankingCheck.requiresBankingMethod && !item.isBankingLawCompliant) return false;
    if (canReadAccounts) return compatibleAccountsForMethod(item.method).length > 0;
    if (isOutgoing && me.role === 'cashier' && !item.isCash) return false;
    return item.hasCompatibleAccount;
  }

  // Ensure default method & account are valid whenever availability changes
  useEffect(() => {
    if (!open || enabledMethods.length === 0) return;

    const getCompat = (method: PaymentMethod) => {
      const allowed = getCompatibleAccountKinds(method);
      const filtered = activeCurrencyAccounts.filter((acc) => allowed.includes(acc.kind));
      if (isOutgoing && me.role === 'cashier') {
        return filtered.filter((acc) => acc.kind === 'cash_box');
      }
      return filtered;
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
      const currentCfg = enabledMethods.find((m) => m.method === current.method);
      const currentValid = Boolean(currentCfg && isAvail(currentCfg));
      const compat = getCompat(current.method);
      const needsAccount =
        canReadAccounts && (!current.accountId || !compat.some((a) => a.id === current.accountId));
      if (currentValid && !needsAccount) return prev;

      const nextCfg =
        (currentValid ? currentCfg : undefined) ??
        enabledMethods.find((m) => isAvail(m)) ??
        enabledMethods[0];
      if (!nextCfg) return prev;
      const nextCompat = getCompat(nextCfg.method);
      const nextAccountId =
        nextCompat.find((a) => a.id === current.accountId)?.id ?? nextCompat[0]?.id ?? '';
      return [{ ...current, method: nextCfg.method, accountId: nextAccountId }];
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

  const fifoPreviewMap = useMemo(() => {
    const map = new Map<string, string>();
    if (allocationMode !== 'fifo') return map;
    try {
      const totalMoney = Money.fromString(partsSum);
      if (!totalMoney.isPositive()) return map;
      const preview = previewFifoAllocations(
        totalMoney.toFixed(),
        selectedItems.map((i) => ({
          id: i.id,
          installmentNumber: i.installmentNumber,
          dueDate: i.dueDate,
          remainingAmount: i.remainingAmount,
        })),
      );
      for (const row of preview) {
        map.set(row.id, row.allocatedAmount);
      }
    } catch {
      // ignore invalid input
    }
    return map;
  }, [allocationMode, partsSum, selectedItems]);

  const cashPartSum = useMemo(() => {
    let total = Money.zero();
    for (const p of parts) {
      if (p.method !== '008') continue;
      try {
        const m = Money.fromString(p.amount.trim());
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

  function updatePartMethod(index: number, nextMethod: PaymentMethod) {
    userTouchedPartsRef.current = true;
    const compat = compatibleAccountsForMethod(nextMethod);
    setParts((prev) =>
      prev.map((row, i) =>
        i === index ? { ...row, method: nextMethod, accountId: compat[0]?.id ?? '' } : row,
      ),
    );
    setSubmitError(null);
  }

  function handleAddPart() {
    userTouchedPartsRef.current = true;
    const targetSum = allocationMode === 'manual' ? manualAssignedTotal : selectedRemainingTotal;
    const left = targetSum.sub(Money.fromString(partsSum));
    const defaultAmount = left.isPositive() ? left.toFixed() : '0.00';
    const firstValid = enabledMethods.find((m) => isMethodAvailable(m)) ?? enabledMethods[0];
    const methodCode: PaymentMethod = firstValid?.method ?? '008';
    setParts((prev) => [
      ...prev,
      {
        key: createKey('batch-part'),
        method: methodCode,
        amount: defaultAmount,
        accountId: compatibleAccountsForMethod(methodCode)[0]?.id ?? '',
        referenceNumber: '',
      },
    ]);
  }

  function toggleSelection(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
    setSubmitError(null);
  }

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

      if (allocationMode === 'fifo') {
        return batchPayObligationsItem(idempotencyKey, {
          kind,
          counterpartyId: selectedCounterpartyId,
          currency: selectedCurrency,
          allocationMode: 'fifo',
          obligationIds: selectedItems.map((i) => i.id),
          parts: cleanedParts,
          paymentDate,
          ...(tenderedValue ? { cashTendered: tenderedValue } : {}),
          ...(trimmedNote ? { note: trimmedNote } : {}),
        });
      }

      const manualList = selectedItems
        .map((item) => {
          const raw = (manualAmounts[item.id] ?? '').trim();
          if (!raw) return null;
          const m = Money.fromString(raw);
          if (!m.isPositive()) return null;
          return { obligationId: item.id, amount: m.toFixed() };
        })
        .filter((x): x is { obligationId: string; amount: string } => x !== null);

      return batchPayObligationsItem(idempotencyKey, {
        kind,
        counterpartyId: selectedCounterpartyId,
        currency: selectedCurrency,
        allocationMode: 'manual',
        allocations: manualList,
        parts: cleanedParts,
        paymentDate,
        ...(tenderedValue ? { cashTendered: tenderedValue } : {}),
        ...(trimmedNote ? { note: trimmedNote } : {}),
      });
    },
    onSuccess: (res) => {
      setIdempotencyKey(createIdempotencyKey());
      onOpenChange(false);
      onSuccess(res.receipt);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        setSubmitError(err.message);
      } else {
        setSubmitError(
          'El pago no se guardó. Puedes reintentar tranquilo: no se va a cobrar dos veces.',
        );
      }
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);

    if (!selectedCounterpartyId || selectedItems.length === 0) {
      setSubmitError('Selecciona al menos un comprobante o cuota pendiente.');
      return;
    }

    let partsTotalMoney = Money.zero();
    for (const part of parts) {
      try {
        const m = Money.fromString(part.amount.trim());
        if (!m.isPositive()) {
          setSubmitError('Cada importe de medio de pago debe ser mayor a cero.');
          return;
        }
        partsTotalMoney = partsTotalMoney.add(m);
      } catch {
        setSubmitError('Ingresa importes válidos con hasta 2 decimales.');
        return;
      }
      const cfg = enabledMethods.find((m) => m.method === part.method);
      if (cfg?.requiresReference && !part.referenceNumber.trim()) {
        setSubmitError(`Ingresa el número de operación para ${cfg.effectiveLabel}.`);
        return;
      }
    }

    if (allocationMode === 'fifo') {
      if (partsTotalMoney.gt(selectedRemainingTotal)) {
        setSubmitError(
          `El total (${formatMoneyDisplay(partsTotalMoney.toFixed(), selectedCurrency)}) supera el saldo pendiente seleccionado (${formatMoneyDisplay(selectedRemainingTotal.toFixed(), selectedCurrency)}).`,
        );
        return;
      }
    } else {
      let hasPositiveManual = false;
      for (const item of selectedItems) {
        const raw = (manualAmounts[item.id] ?? '').trim();
        if (!raw) continue;
        try {
          const m = Money.fromString(raw);
          if (m.isPositive()) {
            hasPositiveManual = true;
            if (m.gt(Money.fromString(item.remainingAmount))) {
              setSubmitError(
                `El monto para ${item.voucherNumber} supera su saldo pendiente (${formatMoneyDisplay(item.remainingAmount, selectedCurrency)}).`,
              );
              return;
            }
          }
        } catch {
          setSubmitError(`El monto indicado para ${item.voucherNumber} no es válido.`);
          return;
        }
      }
      if (!hasPositiveManual) {
        setSubmitError('Ingresa un monto mayor a cero en al menos un comprobante.');
        return;
      }
      if (!manualAssignedTotal.equals(partsTotalMoney)) {
        setSubmitError(
          `La suma asignada (${formatMoneyDisplay(manualAssignedTotal.toFixed(), selectedCurrency)}) debe coincidir con el total del pago (${formatMoneyDisplay(partsTotalMoney.toFixed(), selectedCurrency)}).`,
        );
        return;
      }
    }

    if (cashChangeState.error) {
      setSubmitError(cashChangeState.error);
      return;
    }

    mutation.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="batch-payment-dialog"
        className="max-h-[92vh] overflow-y-auto bg-card sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-primary" aria-hidden="true" />
            <span>{isOutgoing ? copy.payableTitle : copy.receivableTitle}</span>
          </DialogTitle>
          <DialogDescription>
            {isOutgoing ? copy.payableDescription : copy.receivableDescription}
          </DialogDescription>
        </DialogHeader>

        {openObligationsQuery.isLoading ? (
          <div className="space-y-2 py-4 text-sm text-muted-foreground">
            Cargando comprobantes pendientes...
          </div>
        ) : counterpartiesWithBalance.length === 0 ? (
          <div className="space-y-4 py-4">
            <Alert tone="info">{copy.noPendingCounterparties}</Alert>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cerrar
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {submitError ? (
              <Alert tone="error" data-testid="batch-payment-error">
                {submitError}
              </Alert>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="batch-counterparty-select">
                  {isOutgoing ? copy.counterpartySupplierLabel : copy.counterpartyCustomerLabel}
                </Label>
                <Select
                  id="batch-counterparty-select"
                  data-testid="batch-counterparty-select"
                  value={selectedCounterpartyId}
                  onChange={(e) => setSelectedCounterpartyId(e.target.value)}
                >
                  {counterpartiesWithBalance.map((cp) => (
                    <option key={cp.id} value={cp.id}>
                      {cp.name}
                      {cp.doc ? ` · ${cp.doc}` : ''} ({cp.count}{' '}
                      {cp.count === 1 ? 'cuota' : 'cuotas'})
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="batch-currency-select">{copy.currencyLabel}</Label>
                <Select
                  id="batch-currency-select"
                  data-testid="batch-currency-select"
                  value={selectedCurrency}
                  onChange={(e) => setSelectedCurrency(e.target.value as 'PEN' | 'USD')}
                >
                  {availableCurrenciesForCounterparty.map((cur) => (
                    <option key={cur} value={cur}>
                      {cur === 'USD' ? 'Dólares (USD)' : 'Soles (PEN)'}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label>{copy.modeLabel}</Label>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={allocationMode === 'fifo' ? 'default' : 'outline'}
                    data-testid="batch-mode-fifo"
                    onClick={() => {
                      setAllocationMode('fifo');
                      setSubmitError(null);
                    }}
                  >
                    {copy.modeFifoLabel}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={allocationMode === 'manual' ? 'default' : 'outline'}
                    data-testid="batch-mode-manual"
                    onClick={() => {
                      setAllocationMode('manual');
                      setSubmitError(null);
                    }}
                  >
                    {copy.modeManualLabel}
                  </Button>
                </div>
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-border bg-muted/20 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
                  {copy.pendingItemsTitle}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedIds(counterpartyItems.map((i) => i.id))}
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    {copy.selectAllButton}
                  </button>
                  <span className="text-xs text-muted-foreground">·</span>
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="text-xs font-semibold text-muted-foreground hover:underline"
                  >
                    {copy.clearSelectionButton}
                  </button>
                </div>
              </div>

              <ul className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {counterpartyItems.map((item) => {
                  const checked = selectedIds.includes(item.id);
                  const fifoApplied = fifoPreviewMap.get(item.id);
                  return (
                    <li
                      key={item.id}
                      data-testid={`batch-obligation-row-${item.id}`}
                      className={`flex flex-col gap-2 rounded-lg border p-2.5 text-sm sm:flex-row sm:items-center sm:justify-between ${
                        checked
                          ? 'border-primary/40 bg-card'
                          : 'border-border bg-muted/40 opacity-75'
                      }`}
                    >
                      <label className="flex min-w-0 cursor-pointer items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelection(item.id)}
                          data-testid={`batch-obligation-check-${item.id}`}
                          className="mt-0.5 size-4 shrink-0 rounded border-input"
                        />
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-1.5 font-semibold text-foreground">
                            <span className="font-mono">{item.voucherNumber}</span>
                            <span className="text-xs text-muted-foreground">
                              · Cuota {item.installmentNumber}/{item.totalInstallments}
                            </span>
                            {item.isOverdue ? <Badge variant="destructive">Vencida</Badge> : null}
                          </span>
                          <span className="block text-xs text-muted-foreground">
                            Vence {item.dueDate} · Pendiente:{' '}
                            <strong className="font-mono text-foreground tabular-nums">
                              {formatMoneyDisplay(item.remainingAmount, selectedCurrency)}
                            </strong>
                          </span>
                        </span>
                      </label>

                      {checked ? (
                        allocationMode === 'fifo' ? (
                          <span
                            data-testid={`batch-fifo-applied-${item.id}`}
                            className="shrink-0 font-mono text-xs font-semibold text-emerald-700 tabular-nums"
                          >
                            {fifoApplied
                              ? `${copy.willApplyPrefix} ${formatMoneyDisplay(fifoApplied, selectedCurrency)}`
                              : `${copy.willApplyPrefix} ${formatMoneyDisplay('0.00', selectedCurrency)}`}
                          </span>
                        ) : (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <Label
                              htmlFor={`batch-manual-${item.id}`}
                              className="text-xs text-muted-foreground"
                            >
                              {copy.manualAmountLabel}
                            </Label>
                            <Input
                              id={`batch-manual-${item.id}`}
                              data-testid={`batch-manual-amount-${item.id}`}
                              inputMode="decimal"
                              value={manualAmounts[item.id] ?? ''}
                              onChange={(e) => {
                                setManualAmounts((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }));
                                setSubmitError(null);
                              }}
                              className="h-9 w-28 text-right font-mono tabular-nums"
                            />
                          </div>
                        )
                      ) : null}
                    </li>
                  );
                })}
              </ul>

              <div className="flex items-center justify-between border-t border-border pt-2 text-xs">
                <span className="font-semibold text-muted-foreground">
                  {copy.selectedPendingTotalLabel}
                </span>
                <span className="font-mono font-bold text-foreground tabular-nums">
                  {formatMoneyDisplay(selectedRemainingTotal.toFixed(), selectedCurrency)}
                </span>
              </div>
            </div>

            {bankingCheck.requiresBankingMethod ? (
              <Alert tone="warning" data-testid="batch-banking-law-alert">
                {purchasesCopy.bankingLawPrefix}{' '}
                <strong className="font-mono">
                  {selectedCurrency === 'USD' ? 'US$' : 'S/'} {bankingCheck.thresholdAmount}
                </strong>
                : todo pago debe usar banco, Yape, Plin o tarjeta.
              </Alert>
            ) : null}

            <div className="space-y-1.5">
              <Label htmlFor="batch-payment-date">{recordCopy.paymentDateLabel}</Label>
              <Input
                id="batch-payment-date"
                data-testid="batch-payment-date"
                type="date"
                min={latestSelectedIssueDate}
                max={today}
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                required
              />
            </div>

            {parts.length === 1 && parts[0] ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="batch-part-amount-0">Importe ({selectedCurrency})</Label>
                  <Input
                    id="batch-part-amount-0"
                    data-testid="batch-part-amount-0"
                    inputMode="decimal"
                    readOnly={allocationMode === 'manual'}
                    value={parts[0].amount}
                    onChange={(e) => {
                      userTouchedPartsRef.current = true;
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
                      {isOutgoing
                        ? purchasesCopy.paymentMethodLabel
                        : UI_COPY.collect.methodQuestion}
                    </Label>
                    {parts.length < 5 ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="batch-add-part-btn"
                        onClick={handleAddPart}
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{recordCopy.addPartButton}</span>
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
                          data-testid={`batch-method-${item.method}`}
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
                    <Label htmlFor="batch-part-account-0">
                      {isOutgoing ? purchasesCopy.accountLabel : 'Cuenta destino'}
                    </Label>
                    <Select
                      id="batch-part-account-0"
                      value={parts[0].accountId}
                      onChange={(e) => {
                        userTouchedPartsRef.current = true;
                        setParts((prev) =>
                          prev.map((row, i) =>
                            i === 0 ? { ...row, accountId: e.target.value } : row,
                          ),
                        );
                      }}
                    >
                      {compatibleAccountsForMethod(parts[0].method).map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name} ({formatMoneyDisplay(acc.balance, selectedCurrency)})
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : null}

                {enabledMethods.find((m) => m.method === parts[0]?.method)?.requiresReference ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="batch-part-ref-0">{purchasesCopy.referenceLabel}</Label>
                    <Input
                      id="batch-part-ref-0"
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
                      data-testid="batch-add-part-btn"
                      onClick={handleAddPart}
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{recordCopy.addPartButton}</span>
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
                      className="space-y-2.5 rounded-xl border border-border bg-muted/40 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-muted-foreground uppercase">
                          Medio #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            userTouchedPartsRef.current = true;
                            setParts((prev) => prev.filter((_, i) => i !== idx));
                          }}
                          className="inline-flex min-h-9 items-center gap-1 rounded px-2 text-xs font-semibold text-destructive hover:bg-destructive/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{recordCopy.removePartButton}</span>
                        </button>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor={`batch-part-method-${idx}`}>Forma de pago</Label>
                          <Select
                            id={`batch-part-method-${idx}`}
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
                          <Label htmlFor={`batch-part-amount-${idx}`}>
                            Importe ({selectedCurrency})
                          </Label>
                          <Input
                            id={`batch-part-amount-${idx}`}
                            inputMode="decimal"
                            value={part.amount}
                            onChange={(e) => {
                              userTouchedPartsRef.current = true;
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
                          <Label htmlFor={`batch-part-account-${idx}`}>
                            {isOutgoing ? purchasesCopy.accountLabel : 'Cuenta destino'}
                          </Label>
                          <Select
                            id={`batch-part-account-${idx}`}
                            value={part.accountId}
                            onChange={(e) => {
                              userTouchedPartsRef.current = true;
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
                          <Label htmlFor={`batch-part-ref-${idx}`}>
                            {purchasesCopy.referenceLabel}
                          </Label>
                          <Input
                            id={`batch-part-ref-${idx}`}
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
                  <Label htmlFor="batch-cash-tendered-input">
                    {recordCopy.cashTenderedLabel} (opcional)
                  </Label>
                  <Input
                    id="batch-cash-tendered-input"
                    data-testid="batch-cash-tendered-input"
                    inputMode="decimal"
                    value={cashTendered}
                    onChange={(e) => setCashTendered(e.target.value)}
                    placeholder={cashPartSum.toFixed()}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div className="text-sm">
                  <span className="text-muted-foreground">{recordCopy.cashChangeLabel}: </span>
                  <strong
                    data-testid="batch-cash-change-display"
                    className={`font-mono tabular-nums ${
                      cashChangeState.error ? 'text-destructive' : 'text-foreground'
                    }`}
                  >
                    {cashChangeState.error
                      ? cashChangeState.error
                      : cashChangeState.change
                        ? formatMoneyDisplay(cashChangeState.change, selectedCurrency)
                        : formatMoneyDisplay('0.00', selectedCurrency)}
                  </strong>
                </div>
              </div>
            ) : null}

            <div className="space-y-1">
              <Label htmlFor="batch-payment-note">{obligationsCopy.dialogNoteLabel}</Label>
              <Input
                id="batch-payment-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={obligationsCopy.dialogNotePlaceholder}
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
              <span className="font-semibold text-muted-foreground">{recordCopy.sumLabel}</span>
              <span className="font-mono text-base font-bold text-foreground tabular-nums">
                {formatMoneyDisplay(partsSum, selectedCurrency)}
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
                data-testid="batch-payment-submit"
                disabled={mutation.isPending || selectedItems.length === 0 || parts.length === 0}
                className="min-h-11"
              >
                {mutation.isPending ? recordCopy.submittingButton : recordCopy.submitButton}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
