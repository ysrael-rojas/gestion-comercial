'use client';

import { UI_COPY, VOUCHER_TYPE_LABELS } from '@gestion-comercial/copy';
import {
  convertToPen,
  DEFAULT_IGV_RATE,
  deriveSaleAmounts,
  type InstallmentScheduleItem,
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
  Input,
  Label,
  Select,
} from '@gestion-comercial/ui-web';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowLeft, ChevronDown, ChevronUp } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  type Counterparty,
  checkPurchaseNumberStatus,
  createPurchaseItem,
  fetchPurchaseFormContext,
  fetchSupplierPurchaseSeries,
  type MeResponse,
} from '../../lib/api';
import { CounterpartySelector } from '../counterparties/counterparty-selector';
import { CreditScheduleEditor } from '../payments/credit-schedule-editor';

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

  const [paymentCondition, setPaymentCondition] = useState<'cash' | 'credit'>('cash');
  const [creditDueDate, setCreditDueDate] = useState('');
  const [installmentCount, setInstallmentCount] = useState(1);
  const [installmentRows, setInstallmentRows] = useState<InstallmentScheduleItem[]>([]);
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `purchase-${crypto.randomUUID()}`
      : `purchase-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );

  const [formError, setFormError] = useState<string | null>(null);
  const [networkError, setNetworkError] = useState<string | null>(null);

  const ctx = contextQuery.data;
  const igvRate = ctx?.activeIgvRate ?? DEFAULT_IGV_RATE;
  const igvPctLabel = formatIgvPercentageLabel(igvRate);

  useEffect(() => {
    if (ctx && !issueDate) {
      setIssueDate(ctx.today);
    }
    if (ctx && !creditDueDate) {
      setCreditDueDate(ctx.today);
    }
  }, [ctx, issueDate, creditDueDate]);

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

  const createMutation = useMutation({
    mutationFn: (body: Parameters<typeof createPurchaseItem>[0]) =>
      createPurchaseItem(body, idempotencyKey),
    onSuccess: async (result) => {
      setIdempotencyKey(
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `purchase-${crypto.randomUUID()}`
          : `purchase-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      );
      setFormError(null);
      setNetworkError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['purchases'] }),
        queryClient.invalidateQueries({ queryKey: ['suppliers'] }),
        queryClient.invalidateQueries({ queryKey: ['obligations'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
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
        setNetworkError('No pudimos guardar la compra. Inténtalo de nuevo.');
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

    const effectiveIssueDate = issueDate || ctx?.today || new Date().toISOString().slice(0, 10);

    let creditPayload:
      | {
          paymentCondition: 'credit';
          creditDueDate: string;
          installmentCount: number;
          installments: Array<{ dueDate: string; amount: string }>;
        }
      | { paymentCondition: 'cash' };

    if (paymentCondition === 'credit') {
      if (!creditDueDate) {
        setFormError('Ingresa la fecha límite de pago para compras al crédito.');
        return;
      }
      if (creditDueDate < effectiveIssueDate) {
        setFormError('La fecha límite de pago no puede ser anterior a la fecha de emisión.');
        return;
      }
      let sum = Money.zero();
      const normalizedRows: Array<{ dueDate: string; amount: string }> = [];
      for (let i = 0; i < installmentRows.length; i += 1) {
        const row = installmentRows[i];
        if (!row) continue;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dueDate)) {
          setFormError(`La cuota #${i + 1} no tiene una fecha válida.`);
          return;
        }
        if (row.dueDate < effectiveIssueDate || row.dueDate > creditDueDate) {
          setFormError(
            `La cuota #${i + 1} debe vencer entre ${effectiveIssueDate} y ${creditDueDate}.`,
          );
          return;
        }
        try {
          const m = Money.fromString(row.amount.trim());
          if (!m.isPositive()) {
            setFormError(`El monto de la cuota #${i + 1} debe ser mayor a cero.`);
            return;
          }
          sum = sum.add(m);
          normalizedRows.push({ dueDate: row.dueDate, amount: m.toFixed() });
        } catch {
          setFormError(`El monto de la cuota #${i + 1} no es válido.`);
          return;
        }
      }
      if (normalizedRows.length === 0 || !sum.equals(Money.fromString(derivedPreview.total))) {
        setFormError(
          `La suma de las cuotas debe coincidir exactamente con el total (${derivedPreview.total}).`,
        );
        return;
      }
      creditPayload = {
        paymentCondition: 'credit',
        creditDueDate,
        installmentCount: normalizedRows.length,
        installments: normalizedRows,
      };
    } else {
      creditPayload = { paymentCondition: 'cash' };
    }

    createMutation.mutate({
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
      ...creditPayload,
      notes: notes.trim() || undefined,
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
              canCreate={canCreate}
              canMarkDualRole={canCreate}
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

        <CreditScheduleEditor
          condition={paymentCondition}
          onConditionChange={setPaymentCondition}
          totalAmount={derivedPreview?.total ?? null}
          currency={currency}
          issueDate={issueDate || ctx?.today || new Date().toISOString().slice(0, 10)}
          creditDueDate={creditDueDate}
          onCreditDueDateChange={setCreditDueDate}
          installmentCount={installmentCount}
          onInstallmentCountChange={setInstallmentCount}
          rows={installmentRows}
          onRowsChange={setInstallmentRows}
          cashNotice={copy.cashEmitNotice}
        />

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
            {createMutation.isPending ? copy.submittingButton : copy.submitButton}
          </Button>
        </div>
      </form>
    </div>
  );
}
