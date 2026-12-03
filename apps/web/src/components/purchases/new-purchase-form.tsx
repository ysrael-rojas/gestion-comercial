'use client';

import { UI_COPY, VOUCHER_TYPE_LABELS } from '@gestion-comercial/copy';
import {
  buildInstallmentSchedule,
  convertToPen,
  DEFAULT_IGV_RATE,
  deriveSaleAmounts,
  evaluateBankingLaw,
  getCompatibleAccountKinds,
  type LegalThresholdRuleInput,
  Money,
  normalizeSeriesCode,
  parseExchangeRate,
  VOUCHER_TYPES,
  type VoucherType,
} from '@gestion-comercial/domain';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, ChevronDown, ChevronUp, HelpCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  type AccountWithBalance,
  ApiError,
  type Counterparty,
  checkPurchaseNumberStatus,
  createPurchaseItem,
  fetchAccounts,
  fetchPaymentMethodsConfig,
  fetchPurchaseFormContext,
  fetchSupplierPurchaseSeries,
  type MeResponse,
  type PaymentMethodConfigItem,
} from '../../lib/api';
import { CounterpartySelector } from '../counterparties/counterparty-selector';
import { PaymentMethodIcon } from '../payments/payment-method-icon';

function formatIgvPercentageLabel(rate: string): string {
  const numeric = Number.parseFloat(rate);
  if (!Number.isFinite(numeric)) return '18%';
  return `${(numeric * 100).toFixed(2).replace(/\.00$/, '')}%`;
}

function formatMoney(amount: string, currency: 'PEN' | 'USD'): string {
  const prefix = currency === 'USD' ? 'US$' : 'S/';
  const num = Number.parseFloat(amount);
  if (!Number.isFinite(num)) return `${prefix} ${amount}`;
  return `${prefix} ${num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pur-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function NewPurchaseForm({ me }: { me: MeResponse }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const copy = UI_COPY.purchases;
  const canCreate = me.role === 'admin' || me.role === 'cashier';

  const contextQuery = useQuery({
    queryKey: ['purchases', 'form-context'],
    queryFn: fetchPurchaseFormContext,
    enabled: canCreate,
  });

  const paymentMethodsQuery = useQuery({
    queryKey: ['config', 'payment-methods'],
    queryFn: fetchPaymentMethodsConfig,
    enabled: canCreate,
  });

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: fetchAccounts,
    enabled: canCreate,
  });

  const [selectedSupplier, setSelectedSupplier] = useState<Counterparty | null>(null);
  const [voucherType, setVoucherType] = useState<VoucherType>('01');
  const [series, setSeries] = useState('');
  const [correlativo, setCorrelativo] = useState('');
  const [issueDate, setIssueDate] = useState('');
  const [currency, setCurrency] = useState<'PEN' | 'USD'>('PEN');
  const [exchangeRate, setExchangeRate] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [includesIgv, setIncludesIgv] = useState(true);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [isCreditFiscal, setIsCreditFiscal] = useState(true);
  const [userToggledCreditFiscal, setUserToggledCreditFiscal] = useState(false);
  const [notes, setNotes] = useState('');

  const [payMode, setPayMode] = useState<'now' | 'later'>('now');
  const [installmentsCount, setInstallmentsCount] = useState(1);
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethodConfigItem | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [whyDialogOpen, setWhyDialogOpen] = useState(false);

  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey());
  const [formError, setFormError] = useState<string | null>(null);
  const [networkError, setNetworkError] = useState<string | null>(null);

  const ctx = contextQuery.data;
  const igvRate = ctx?.activeIgvRate ?? DEFAULT_IGV_RATE;
  const igvPctLabel = formatIgvPercentageLabel(igvRate);

  useEffect(() => {
    if (ctx && !issueDate) {
      setIssueDate(ctx.today);
    }
  }, [ctx, issueDate]);

  // Supplier's previously used series for autocomplete suggestions (non-restrictive)
  const supplierSeriesQuery = useQuery({
    queryKey: ['suppliers', selectedSupplier?.id ?? '', 'purchase-series'],
    queryFn: () => fetchSupplierPurchaseSeries(selectedSupplier?.id ?? ''),
    enabled: Boolean(selectedSupplier?.id) && canCreate,
  });

  const seriesSuggestions = useMemo(() => {
    const all = supplierSeriesQuery.data?.items ?? [];
    const seen = new Set<string>();
    const filtered: Array<{ series: string; voucherType: VoucherType; lastCorrelativo: number }> =
      [];
    for (const item of all) {
      if (item.voucherType === voucherType && !seen.has(item.series)) {
        seen.add(item.series);
        filtered.push(item);
      }
    }
    for (const item of all) {
      if (!seen.has(item.series)) {
        seen.add(item.series);
        filtered.push(item);
      }
    }
    return filtered;
  }, [supplierSeriesQuery.data, voucherType]);

  // Pre-validate number per supplier
  const normalizedSeries = normalizeSeriesCode(series);
  const parsedCorrelativo = Number.parseInt(correlativo, 10);
  const shouldCheckNumber =
    Boolean(selectedSupplier?.id) &&
    /^[A-Z0-9]{4}$/.test(normalizedSeries) &&
    Number.isInteger(parsedCorrelativo) &&
    parsedCorrelativo >= 1;

  const numberCheckQuery = useQuery({
    queryKey: [
      'purchases',
      'check-number',
      selectedSupplier?.id ?? '',
      voucherType,
      normalizedSeries,
      parsedCorrelativo,
    ],
    queryFn: () =>
      checkPurchaseNumberStatus({
        supplierId: selectedSupplier?.id ?? '',
        voucherType,
        series: normalizedSeries,
        correlativo: parsedCorrelativo,
      }),
    enabled: shouldCheckNumber,
    retry: false,
  });

  const numberCheck = numberCheckQuery.data;
  const isDuplicateBlocked = Boolean(numberCheck?.isDuplicate);
  const gapWarning = numberCheck?.warnings.find((w) => w.code === 'gap');

  // Live IGV derivation
  const derivedPreview = useMemo(() => {
    const trimmed = amountInput.trim();
    if (!trimmed) return null;
    try {
      const parsed = Money.fromString(trimmed);
      if (!parsed.isPositive()) return null;
      return deriveSaleAmounts({
        amount: trimmed,
        includesIgv,
        igvRate,
      });
    } catch {
      return null;
    }
  }, [amountInput, includesIgv, igvRate]);

  // Live PEN equivalent
  const penEquivalent = useMemo(() => {
    if (currency !== 'USD' || !derivedPreview) return null;
    const trimmedRate = exchangeRate.trim();
    if (!trimmedRate) return null;
    try {
      const normalized = parseExchangeRate(trimmedRate);
      return convertToPen(derivedPreview.total, normalized).toFixed();
    } catch {
      return null;
    }
  }, [currency, derivedPreview, exchangeRate]);

  const thresholdsList = useMemo<LegalThresholdRuleInput[]>(() => {
    const t = paymentMethodsQuery.data?.thresholds;
    if (!t) return [];
    return [t.bankingLawPen, t.bankingLawUsd, t.unidentifiedBoletaPen]
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .map((item) => ({
        kind: item.kind,
        amount: item.amount,
        currency: item.currency,
        validFrom: item.validFrom,
        validTo: item.validTo,
        legalReference: item.legalReference,
      }));
  }, [paymentMethodsQuery.data]);

  const bankingEval = useMemo(() => {
    const amountToCheck = derivedPreview?.total ?? null;
    if (!amountToCheck) {
      return {
        requiresBankingMethod: false,
        thresholdAmount:
          currency === 'USD'
            ? (paymentMethodsQuery.data?.thresholds.bankingLawUsd?.amount ?? '500.00')
            : (paymentMethodsQuery.data?.thresholds.bankingLawPen?.amount ?? '2000.00'),
        currency,
        legalReference: null,
        isMethodAllowed: true,
      };
    }
    return evaluateBankingLaw({
      amount: amountToCheck,
      currency,
      thresholds: thresholdsList,
      issueDate: issueDate || undefined,
    });
  }, [currency, derivedPreview?.total, issueDate, paymentMethodsQuery.data, thresholdsList]);

  const enabledPaymentMethods = useMemo(() => {
    const items = paymentMethodsQuery.data?.items ?? [];
    return items
      .filter((item) => item.isEnabled && !item.isCreditDeferred)
      .sort((a, b) => a.displayOrder - b.displayOrder);
  }, [paymentMethodsQuery.data]);

  const activeAccounts = useMemo(
    () =>
      (accountsQuery.data?.items ?? []).filter((acc) => acc.isActive && acc.currency === currency),
    [accountsQuery.data, currency],
  );

  // Accounts compatible with selected payment method
  const compatibleAccounts = useMemo<AccountWithBalance[]>(() => {
    if (!selectedMethod) return [];
    const allowedKinds = getCompatibleAccountKinds(selectedMethod.method);
    return activeAccounts.filter((acc) => {
      if (me.role === 'cashier' && acc.kind !== 'cash_box') return false;
      return allowedKinds.includes(acc.kind);
    });
  }, [activeAccounts, me.role, selectedMethod]);

  const isMethodAvailable = useCallback(
    (item: PaymentMethodConfigItem): boolean => {
      if (bankingEval.requiresBankingMethod && !item.isBankingLawCompliant) return false;
      const allowedKinds = getCompatibleAccountKinds(item.method);
      const hasAccount = activeAccounts.some((acc) => {
        if (me.role === 'cashier' && acc.kind !== 'cash_box') return false;
        return allowedKinds.includes(acc.kind);
      });
      return hasAccount;
    },
    [activeAccounts, bankingEval.requiresBankingMethod, me.role],
  );

  // Pick a default available method when switching to payMode='now' or when banking rule disables current
  useEffect(() => {
    if (payMode !== 'now' || enabledPaymentMethods.length === 0) return;
    const stillValid = selectedMethod && isMethodAvailable(selectedMethod);
    if (!stillValid) {
      const firstAvailable = enabledPaymentMethods.find((m) => isMethodAvailable(m)) ?? null;
      setSelectedMethod(firstAvailable);
    }
  }, [payMode, enabledPaymentMethods, selectedMethod, isMethodAvailable]);

  // Keep selectedAccountId synced with compatibleAccounts
  useEffect(() => {
    if (compatibleAccounts.length === 0) {
      setSelectedAccountId('');
      return;
    }
    const stillValid = compatibleAccounts.some((a) => a.id === selectedAccountId);
    if (!stillValid) {
      const preferred =
        selectedMethod && (selectedMethod.method === 'yape' || selectedMethod.method === 'plin')
          ? compatibleAccounts.find((a) => a.name.toLowerCase().includes(selectedMethod.method))
          : undefined;
      setSelectedAccountId((preferred ?? compatibleAccounts[0])?.id ?? '');
    }
  }, [compatibleAccounts, selectedAccountId, selectedMethod]);

  const createMutation = useMutation({
    mutationFn: (vars: { body: Parameters<typeof createPurchaseItem>[0]; key?: string }) =>
      createPurchaseItem(vars.body, vars.key),
    onSuccess: async (result) => {
      setFormError(null);
      setNetworkError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['purchases'] }),
        queryClient.invalidateQueries({ queryKey: ['suppliers'] }),
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['ledger'] }),
        queryClient.invalidateQueries({ queryKey: ['cash-sessions'] }),
      ]);
      const gapMsg = result.warnings.find((w) => w.code === 'gap')?.message;
      const query = gapMsg ? `?created=1&gap=${encodeURIComponent(gapMsg)}` : '?created=1';
      router.push(`/compras/${result.purchase.id}${query}`);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        setNetworkError(null);
        setFormError(err.message);
      } else {
        setFormError(null);
        setNetworkError(copy.networkPaymentError);
      }
    },
  });

  function handleVoucherTypeChange(nextType: VoucherType) {
    setVoucherType(nextType);
    if (!userToggledCreditFiscal) {
      setIsCreditFiscal(nextType === '01' && includesIgv);
    }
  }

  function handleSupplierSelect(supplier: Counterparty | null) {
    setSelectedSupplier(supplier);
    setFormError(null);
    setIdempotencyKey(createIdempotencyKey());
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setNetworkError(null);

    if (!selectedSupplier) {
      setFormError('Selecciona un proveedor para registrar la compra.');
      return;
    }
    if (!/^[A-Z0-9]{4}$/.test(normalizedSeries)) {
      setFormError('Ingresa una serie válida de 4 caracteres (ej. F001 o E001).');
      return;
    }
    if (!Number.isInteger(parsedCorrelativo) || parsedCorrelativo < 1) {
      setFormError('Ingresa un número válido mayor o igual a 1.');
      return;
    }
    if (isDuplicateBlocked) {
      setFormError(numberCheck?.blockingError ?? 'Este comprobante ya está registrado.');
      return;
    }
    if (!derivedPreview) {
      setFormError('Ingresa un total válido mayor a cero.');
      return;
    }
    if (currency === 'USD' && !penEquivalent) {
      setFormError('Ingresa un tipo de cambio válido mayor a cero.');
      return;
    }

    if (payMode === 'now') {
      if (!selectedMethod || !isMethodAvailable(selectedMethod)) {
        setFormError('Elige una forma de pago y una cuenta válida para registrar el pago.');
        return;
      }
      if (!selectedAccountId) {
        setFormError('Selecciona la cuenta desde donde sale el dinero.');
        return;
      }
      if (selectedMethod.requiresReference && !referenceNumber.trim()) {
        setFormError(copy.referenceRequiredHint);
        return;
      }
    }

    const firstDueBase = issueDate || ctx?.today || new Date().toISOString().slice(0, 10);
    let installmentsPayload: Array<{ dueDate: string; amount: string }> | undefined;
    if (payMode === 'later' && installmentsCount > 1 && derivedPreview) {
      try {
        installmentsPayload = buildInstallmentSchedule({
          total: derivedPreview.total,
          count: installmentsCount,
          firstDueDate: firstDueBase,
          intervalDays: 15,
        }).map((item) => ({ dueDate: item.dueDate, amount: item.amount }));
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'No pudimos calcular las cuotas.');
        return;
      }
    }

    createMutation.mutate({
      key: payMode === 'now' ? idempotencyKey : undefined,
      body: {
        supplierId: selectedSupplier.id,
        voucherType,
        series: normalizedSeries,
        correlativo: parsedCorrelativo,
        issueDate: issueDate || undefined,
        currency,
        exchangeRate: currency === 'USD' ? exchangeRate.trim() : undefined,
        amount: amountInput.trim(),
        includesIgv,
        isCreditFiscal,
        notes: notes.trim() || undefined,
        payment:
          payMode === 'now' && selectedMethod
            ? {
                method: selectedMethod.method,
                accountId: selectedAccountId,
                referenceNumber: referenceNumber.trim() || undefined,
                paymentDate: issueDate || undefined,
              }
            : null,
        installments: installmentsPayload,
      },
    });
  }

  if (!canCreate) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Card className="space-y-4">
          <h1 className="text-xl font-bold text-foreground">{copy.createAccessDeniedTitle}</h1>
          <p className="text-sm text-muted-foreground">{copy.createAccessDeniedDescription}</p>
          <Link
            href="/compras"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{copy.backToListButton}</span>
          </Link>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            {copy.newTitle}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">{copy.newSubtitle}</p>
        </div>

        <Link
          href="/compras"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{copy.backToListButton}</span>
        </Link>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Proveedor y documento</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <CounterpartySelector
              kind="supplier"
              selected={selectedSupplier}
              onSelect={handleSupplierSelect}
              label={copy.supplierLabel}
            />

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="purchase-voucher-type">{copy.voucherTypeLabel}</Label>
                <Select
                  id="purchase-voucher-type"
                  value={voucherType}
                  onChange={(e) => handleVoucherTypeChange(e.target.value as VoucherType)}
                >
                  {VOUCHER_TYPES.map((vt) => (
                    <option key={vt} value={vt}>
                      {VOUCHER_TYPE_LABELS[vt]}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="purchase-series">{copy.seriesLabel}</Label>
                <Input
                  id="purchase-series"
                  data-testid="purchase-series-input"
                  list="supplier-series-suggestions"
                  maxLength={4}
                  value={series}
                  onChange={(e) => {
                    setSeries(e.target.value.toUpperCase());
                    setFormError(null);
                  }}
                  placeholder={copy.seriesPlaceholder}
                  className="font-mono uppercase"
                />
                <datalist id="supplier-series-suggestions">
                  {seriesSuggestions.map((s) => (
                    <option key={`${s.voucherType}-${s.series}`} value={s.series}>
                      {VOUCHER_TYPE_LABELS[s.voucherType]} (último {s.lastCorrelativo})
                    </option>
                  ))}
                </datalist>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="purchase-number">{copy.numberLabel}</Label>
                <Input
                  id="purchase-number"
                  data-testid="purchase-number-input"
                  type="text"
                  inputMode="numeric"
                  value={correlativo}
                  onChange={(e) => {
                    setCorrelativo(e.target.value.replace(/\D/g, ''));
                    setFormError(null);
                  }}
                  placeholder={copy.numberPlaceholder}
                  className="font-mono tabular-nums"
                />
              </div>
            </div>

            {selectedSupplier && seriesSuggestions.length > 0 ? (
              <div
                data-testid="supplier-series-suggestions-chips"
                className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
              >
                <span>{copy.previousSeriesLabel}</span>
                {seriesSuggestions.map((s) => (
                  <button
                    key={`${s.voucherType}-${s.series}`}
                    type="button"
                    data-testid={`series-suggestion-${s.series}`}
                    onClick={() => {
                      setSeries(s.series);
                      setVoucherType(s.voucherType);
                    }}
                    className={`inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-md border px-2.5 py-1 font-mono font-semibold transition-colors ${
                      normalizedSeries === s.series
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-muted/60 text-foreground hover:bg-muted'
                    }`}
                  >
                    <span>{s.series}</span>
                    <span className="font-sans font-normal opacity-80">
                      (último {s.lastCorrelativo})
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{copy.seriesHint}</p>
            )}

            {numberCheck?.isDuplicate && numberCheck.blockingError ? (
              <Alert tone="error" data-testid="purchase-duplicate-error">
                {numberCheck.blockingError}
              </Alert>
            ) : null}

            {!numberCheck?.isDuplicate && gapWarning ? (
              <Alert tone="warning" data-testid="purchase-gap-warning">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{gapWarning.message}</span>
                </div>
              </Alert>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="purchase-issue-date">{copy.issueDateLabel}</Label>
                <Input
                  id="purchase-issue-date"
                  type="date"
                  value={issueDate}
                  max={ctx?.today}
                  onChange={(e) => setIssueDate(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="purchase-notes">{copy.notesLabel}</Label>
                <Input
                  id="purchase-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={copy.notesPlaceholder}
                />
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Importe e IGV</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="purchase-amount">
                  {includesIgv ? copy.totalLabel : copy.subtotalLabel}
                </Label>
                <div className="relative">
                  <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 font-mono text-base font-bold text-muted-foreground">
                    {currency === 'USD' ? 'US$' : 'S/'}
                  </span>
                  <Input
                    id="purchase-amount"
                    data-testid="purchase-total-input"
                    type="text"
                    inputMode="decimal"
                    value={amountInput}
                    onChange={(e) => {
                      setAmountInput(e.target.value);
                      setFormError(null);
                    }}
                    placeholder="0.00"
                    className="pl-12 font-mono text-xl font-bold tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="purchase-currency">{copy.currencyLabel}</Label>
                <Select
                  id="purchase-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value as 'PEN' | 'USD')}
                >
                  <option value="PEN">Soles (PEN)</option>
                  <option value="USD">Dólares (USD)</option>
                </Select>
              </div>
            </div>

            {currency === 'USD' ? (
              <div className="grid gap-4 rounded-lg border border-blue-200 bg-blue-50/50 p-3.5 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="purchase-exchange-rate">{copy.exchangeRateLabel}</Label>
                  <Input
                    id="purchase-exchange-rate"
                    type="text"
                    inputMode="decimal"
                    value={exchangeRate}
                    onChange={(e) => setExchangeRate(e.target.value)}
                    placeholder={copy.exchangeRatePlaceholder}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div className="flex flex-col justify-center">
                  <span className="text-xs font-semibold text-muted-foreground uppercase">
                    {copy.penEquivalentPrefix}
                  </span>
                  <span className="mt-1 font-mono text-lg font-bold text-foreground tabular-nums">
                    {penEquivalent ? formatMoney(penEquivalent, 'PEN') : 'S/ —'}
                  </span>
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label
                htmlFor="purchase-includes-igv"
                className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-semibold text-foreground"
              >
                <input
                  id="purchase-includes-igv"
                  type="checkbox"
                  checked={includesIgv}
                  onChange={(e) => setIncludesIgv(e.target.checked)}
                  className="size-5 rounded border-input text-primary focus:ring-ring"
                />
                <span>{copy.includesIgvLabel}</span>
              </label>

              <button
                type="button"
                aria-expanded={showBreakdown}
                onClick={() => setShowBreakdown((prev) => !prev)}
                className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold text-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span>{showBreakdown ? copy.hideBreakdownLabel : copy.showBreakdownLabel}</span>
                {showBreakdown ? (
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>

            {showBreakdown ? (
              <dl
                data-testid="purchase-igv-breakdown"
                className="grid grid-cols-3 gap-3 rounded-lg border border-border bg-muted/40 p-3.5 text-sm"
              >
                <div>
                  <dt className="text-xs font-semibold text-muted-foreground">
                    {copy.subtotalLabel}
                  </dt>
                  <dd
                    data-testid="purchase-breakdown-subtotal"
                    className="mt-1 font-mono font-bold text-foreground tabular-nums"
                  >
                    {derivedPreview ? derivedPreview.subtotal : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-muted-foreground">
                    {copy.igvLabel} ({igvPctLabel})
                  </dt>
                  <dd
                    data-testid="purchase-breakdown-igv"
                    className="mt-1 font-mono font-bold text-foreground tabular-nums"
                  >
                    {derivedPreview ? derivedPreview.igvAmount : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold text-muted-foreground">{copy.totalLabel}</dt>
                  <dd
                    data-testid="purchase-breakdown-total"
                    className="mt-1 font-mono font-bold text-foreground tabular-nums"
                  >
                    {derivedPreview ? derivedPreview.total : '—'}
                  </dd>
                </div>
              </dl>
            ) : null}

            <div className="rounded-lg border border-border/80 bg-muted/30 p-3.5">
              <label
                htmlFor="purchase-credit-fiscal"
                className="flex min-h-11 cursor-pointer items-start gap-3"
              >
                <input
                  id="purchase-credit-fiscal"
                  data-testid="purchase-credit-fiscal-checkbox"
                  type="checkbox"
                  checked={isCreditFiscal}
                  onChange={(e) => {
                    setUserToggledCreditFiscal(true);
                    setIsCreditFiscal(e.target.checked);
                  }}
                  className="mt-1 size-5 shrink-0 rounded border-input text-primary focus:ring-ring"
                />
                <span>
                  <span className="block text-sm font-bold text-foreground">
                    {copy.creditFiscalLabel}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {copy.creditFiscalHint}
                  </span>
                </span>
              </label>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{copy.paymentSectionTitle}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <fieldset className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-muted/40 p-1.5">
              <button
                type="button"
                data-testid="purchase-pay-now-btn"
                onClick={() => setPayMode('now')}
                className={`min-h-11 cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  payMode === 'now'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-foreground hover:bg-muted'
                }`}
              >
                {copy.payNowOption}
              </button>
              <button
                type="button"
                data-testid="purchase-pay-later-btn"
                onClick={() => setPayMode('later')}
                className={`min-h-11 cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  payMode === 'later'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-foreground hover:bg-muted'
                }`}
              >
                {copy.payLaterOption}
              </button>
            </fieldset>

            {payMode === 'now' ? (
              <div className="space-y-4">
                {me.role === 'cashier' ? <Alert tone="info">{copy.cashierBankHint}</Alert> : null}

                {bankingEval.requiresBankingMethod ? (
                  <Alert tone="warning">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {copy.bankingLawPrefix}{' '}
                        <strong className="font-mono">
                          {currency === 'USD' ? 'US$' : 'S/'} {bankingEval.thresholdAmount}
                        </strong>{' '}
                        {copy.bankingLawSuffix}
                      </span>
                      <button
                        type="button"
                        onClick={() => setWhyDialogOpen(true)}
                        className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded px-2 text-xs font-bold underline"
                      >
                        <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{copy.whyLinkLabel}</span>
                      </button>
                    </div>
                  </Alert>
                ) : null}

                <div className="space-y-2">
                  <Label>{copy.paymentMethodLabel}</Label>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {enabledPaymentMethods.map((item) => {
                      const available = isMethodAvailable(item);
                      const isSelected = selectedMethod?.method === item.method;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={!available}
                          data-testid={`purchase-method-${item.method}`}
                          onClick={() => {
                            setSelectedMethod(item);
                            setFormError(null);
                          }}
                          className={`flex min-h-12 items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                            !available
                              ? 'cursor-not-allowed border-border bg-muted/60 text-muted-foreground opacity-60'
                              : isSelected
                                ? 'cursor-pointer border-primary bg-primary text-primary-foreground shadow-xs'
                                : 'cursor-pointer border-border bg-card text-foreground hover:bg-muted'
                          }`}
                        >
                          <PaymentMethodIcon method={item.method} className="h-5 w-5 shrink-0" />
                          <span className="truncate">{item.effectiveLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {selectedMethod ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="purchase-payment-account">{copy.accountLabel}</Label>
                      {compatibleAccounts.length > 0 ? (
                        <Select
                          id="purchase-payment-account"
                          data-testid="purchase-account-select"
                          value={selectedAccountId}
                          onChange={(e) => setSelectedAccountId(e.target.value)}
                        >
                          {compatibleAccounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.name} ({formatMoney(acc.balance, acc.currency)})
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Alert tone="warning">{copy.noCompatibleAccountHint}</Alert>
                      )}
                    </div>

                    {selectedMethod.requiresReference ? (
                      <div className="space-y-1.5">
                        <Label htmlFor="purchase-payment-reference">{copy.referenceLabel}</Label>
                        <Input
                          id="purchase-payment-reference"
                          data-testid="purchase-reference-input"
                          value={referenceNumber}
                          onChange={(e) => setReferenceNumber(e.target.value)}
                          placeholder={copy.referencePlaceholder}
                          className="font-mono"
                        />
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <Alert tone="warning">{copy.noCompatibleAccountHint}</Alert>
                )}
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-3.5">
                <div className="space-y-1.5">
                  <Label htmlFor="purchase-installments-count">
                    {UI_COPY.credit.installmentsCountLabel}
                  </Label>
                  <div className="flex flex-wrap items-center gap-2">
                    {[1, 2, 3, 4].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setInstallmentsCount(preset)}
                        className={`min-h-11 cursor-pointer rounded-lg border px-3 py-2 text-sm font-semibold ${
                          installmentsCount === preset
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-card text-foreground hover:bg-muted'
                        }`}
                      >
                        {preset} {preset === 1 ? 'cuota' : 'cuotas'}
                      </button>
                    ))}
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  {installmentsCount === 1
                    ? 'Se creará 1 cuota pendiente en Por pagar según los días de pago del proveedor.'
                    : `Se crearán ${installmentsCount} cuotas cada 15 días en Por pagar sin mover caja hasta que registres cada pago.`}
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {formError ? <Alert tone="error">{formError}</Alert> : null}
        {networkError ? <Alert tone="warning">{networkError}</Alert> : null}

        <div className="flex flex-wrap items-center justify-end gap-3">
          <Link
            href="/compras"
            className="inline-flex min-h-11 items-center rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
          >
            Cancelar
          </Link>
          <Button
            type="submit"
            data-testid="purchase-submit-button"
            disabled={createMutation.isPending || isDuplicateBlocked}
            className="min-h-11"
          >
            {createMutation.isPending
              ? copy.submittingButton
              : payMode === 'now'
                ? copy.submitWithPaymentButton
                : copy.submitButton}
          </Button>
        </div>
      </form>

      <Dialog open={whyDialogOpen} onOpenChange={setWhyDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{copy.bankingLawDialogTitle}</DialogTitle>
            <DialogDescription>{copy.bankingLawDialogBody}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={() => setWhyDialogOpen(false)}>
              {copy.closeDialogButton}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
