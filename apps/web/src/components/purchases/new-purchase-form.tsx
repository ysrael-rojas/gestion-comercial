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
import { AlertTriangle, ArrowLeft } from 'lucide-react';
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
import { createIdempotencyKey } from '../../lib/idempotency';
import { queryKeys } from '../../lib/query-keys';
import { CounterpartySelector } from '../counterparties/counterparty-selector';
import { validateCreditSchedule } from '../documents/validate-credit-schedule';
import { VoucherAmountSection } from '../documents/voucher-amount-section';
import { CreditScheduleEditor } from '../payments/credit-schedule-editor';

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
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey('purchase'));

  const [formError, setFormError] = useState<string | null>(null);
  const [networkError, setNetworkError] = useState<string | null>(null);

  const ctx = contextQuery.data;
  const igvRate = ctx?.activeIgvRate ?? DEFAULT_IGV_RATE;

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
      setIdempotencyKey(createIdempotencyKey('purchase'));
      setFormError(null);
      setNetworkError(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.purchases }),
        queryClient.invalidateQueries({ queryKey: queryKeys.suppliers }),
        queryClient.invalidateQueries({ queryKey: queryKeys.obligations }),
        queryClient.invalidateQueries({ queryKey: queryKeys.dashboard }),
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

    const creditResult = validateCreditSchedule({
      condition: paymentCondition,
      creditDueDate,
      effectiveIssueDate,
      installmentRows,
      expectedTotal: derivedPreview.total,
      entityLabel: 'compras',
    });
    if (!creditResult.ok) {
      setFormError(creditResult.error);
      return;
    }
    const creditPayload = creditResult.payload;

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
            <VoucherAmountSection
              idPrefix="purchase"
              amountInput={amountInput}
              onAmountChange={(value) => {
                setAmountInput(value);
                setFormError(null);
              }}
              currency={currency}
              onCurrencyChange={setCurrency}
              exchangeRate={exchangeRate}
              onExchangeRateChange={setExchangeRate}
              penEquivalent={penEquivalent}
              includesIgv={includesIgv}
              onIncludesIgvChange={setIncludesIgv}
              showBreakdown={showBreakdown}
              onToggleBreakdown={() => setShowBreakdown((prev) => !prev)}
              derivedPreview={derivedPreview}
              igvRate={igvRate}
              labels={{
                totalInput: copy.totalLabel,
                subtotalInput: copy.subtotalLabel,
                currency: copy.currencyLabel,
                exchangeRate: copy.exchangeRateLabel,
                exchangeRatePlaceholder: copy.exchangeRatePlaceholder,
                penEquivalent: copy.penEquivalentPrefix,
                includesIgv: copy.includesIgvLabel,
                showBreakdown: copy.showBreakdownLabel,
                hideBreakdown: copy.hideBreakdownLabel,
                breakdownSubtotal: copy.subtotalLabel,
                breakdownIgv: copy.igvLabel,
                breakdownTotal: copy.totalLabel,
              }}
              testIds={{
                amountInput: 'purchase-total-input',
                breakdown: 'purchase-igv-breakdown',
                breakdownSubtotal: 'purchase-breakdown-subtotal',
                breakdownIgv: 'purchase-breakdown-igv',
                breakdownTotal: 'purchase-breakdown-total',
              }}
            />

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
