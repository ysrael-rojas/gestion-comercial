'use client';

import { SUNAT_STATUS_LABELS, UI_COPY, VOUCHER_TYPE_LABELS } from '@gestion-comercial/copy';
import {
  convertToPen,
  DEFAULT_IGV_RATE,
  deriveSaleAmounts,
  formatVoucherId,
  type InstallmentScheduleItem,
  isValidSeriesCodeForType,
  Money,
  normalizeSeriesCode,
  parseExchangeRate,
  SUNAT_STATUSES,
  type SunatStatus,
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
import { AlertTriangle, ArrowLeft, CheckCircle2, ChevronDown, ChevronUp } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  type Counterparty,
  checkSaleNumberStatus,
  createSaleItem,
  fetchSaleFormContext,
  type MeResponse,
  type VoucherSeries,
  voidGapSaleItem,
} from '../../lib/api';
import { CounterpartySelector } from '../counterparties/counterparty-selector';
import { CreditScheduleEditor } from '../payments/credit-schedule-editor';

const HISTORICAL_SUNAT_STATUSES: readonly SunatStatus[] = SUNAT_STATUSES.filter(
  (s) => s !== 'not_applicable',
);

function formatIgvPercentageLabel(rate: string): string {
  const numeric = Number.parseFloat(rate);
  if (!Number.isFinite(numeric)) return '18%';
  return `${(numeric * 100).toFixed(2).replace(/\.00$/, '')}%`;
}

function formatPenDisplay(amount: string): string {
  const num = Number.parseFloat(amount);
  if (!Number.isFinite(num)) return `S/ ${amount}`;
  return `S/ ${num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function NewSaleForm({ me }: { me: MeResponse }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const copy = UI_COPY.sales;

  const isReadOnly = me.role === 'accountant';
  const contextQuery = useQuery({
    queryKey: ['sales', 'form-context'],
    queryFn: fetchSaleFormContext,
    enabled: !isReadOnly,
  });

  const [origin, setOrigin] = useState<'this_system' | 'external'>('this_system');
  const [voucherType, setVoucherType] = useState<VoucherType>('03');
  const [userPickedVoucherType, setUserPickedVoucherType] = useState(false);
  const [selectedSeriesId, setSelectedSeriesId] = useState('');
  const [manualCorrelativo, setManualCorrelativo] = useState('');
  const [externalSeries, setExternalSeries] = useState('');
  const [externalCorrelativo, setExternalCorrelativo] = useState('');
  const [issueDate, setIssueDate] = useState('');
  const [sunatStatus, setSunatStatus] = useState<SunatStatus>('accepted');

  const [selectedCustomer, setSelectedCustomer] = useState<Counterparty | null>(null);
  const [currency, setCurrency] = useState<'PEN' | 'USD'>('PEN');
  const [exchangeRate, setExchangeRate] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [includesIgv, setIncludesIgv] = useState(true);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [notes, setNotes] = useState('');
  const [paymentCondition, setPaymentCondition] = useState<'cash' | 'credit'>('cash');
  const [creditDueDate, setCreditDueDate] = useState('');
  const [installmentCount, setInstallmentCount] = useState(1);
  const [installmentRows, setInstallmentRows] = useState<InstallmentScheduleItem[]>([]);
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `sale-${crypto.randomUUID()}`
      : `sale-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [gapMessage, setGapMessage] = useState<string | null>(null);

  const ctx = contextQuery.data;
  const igvRate = ctx?.activeIgvRate ?? DEFAULT_IGV_RATE;
  const igvPctLabel = formatIgvPercentageLabel(igvRate);
  const canLoadHistorical = ctx?.canLoadHistorical ?? false;

  useEffect(() => {
    if (!ctx) return;
    if (!issueDate) {
      setIssueDate(ctx.today);
    }
    if (!creditDueDate) {
      setCreditDueDate(ctx.today);
    }
    if (!userPickedVoucherType) {
      setVoucherType(ctx.defaultVoucherType);
    }
  }, [ctx, issueDate, creditDueDate, userPickedVoucherType]);

  const activeSeriesForType = useMemo(() => {
    if (!ctx) return [] as VoucherSeries[];
    return ctx.series.filter((s) => s.voucherType === voucherType && s.isActive);
  }, [ctx, voucherType]);

  const allSeriesForType = useMemo(() => {
    if (!ctx) return [] as VoucherSeries[];
    return ctx.series.filter((s) => s.voucherType === voucherType);
  }, [ctx, voucherType]);

  useEffect(() => {
    if (origin !== 'this_system') return;
    if (activeSeriesForType.length === 0) {
      setSelectedSeriesId('');
      return;
    }
    const stillValid = activeSeriesForType.some((s) => s.id === selectedSeriesId);
    if (!stillValid) {
      const def = activeSeriesForType.find((s) => s.isDefault) ?? activeSeriesForType[0];
      if (def) {
        setSelectedSeriesId(def.id);
      }
    }
  }, [activeSeriesForType, origin, selectedSeriesId]);

  const selectedSeriesObj = useMemo(
    () => activeSeriesForType.find((s) => s.id === selectedSeriesId) ?? null,
    [activeSeriesForType, selectedSeriesId],
  );

  function handleCustomerSelect(customer: Counterparty | null) {
    setSelectedCustomer(customer);
    setFormError(null);
    if (!customer || userPickedVoucherType || !ctx) return;

    if (customer.documentType === '6') {
      const hasInvoiceSeries = ctx.series.some((s) => s.voucherType === '01' && s.isActive);
      if (hasInvoiceSeries || origin === 'external') {
        setVoucherType('01');
        return;
      }
    }
    setVoucherType(ctx.defaultVoucherType);
  }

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

  // Live PEN equivalent for USD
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

  // Live number check for external (or manual series in this_system)
  const effectiveSeriesForCheck =
    origin === 'external' ? normalizeSeriesCode(externalSeries) : (selectedSeriesObj?.series ?? '');
  const effectiveCorrelativoRaw =
    origin === 'external'
      ? externalCorrelativo
      : selectedSeriesObj?.numberingMode === 'manual'
        ? manualCorrelativo
        : '';
  const parsedCheckCorrelativo = Number.parseInt(effectiveCorrelativoRaw, 10);
  const shouldCheckNumber =
    (origin === 'external' || selectedSeriesObj?.numberingMode === 'manual') &&
    canLoadHistorical &&
    /^[A-Z0-9]{4}$/.test(effectiveSeriesForCheck) &&
    isValidSeriesCodeForType(voucherType, effectiveSeriesForCheck) &&
    Number.isInteger(parsedCheckCorrelativo) &&
    parsedCheckCorrelativo >= 1;

  const numberCheckQuery = useQuery({
    queryKey: [
      'sales',
      'check-number',
      voucherType,
      effectiveSeriesForCheck,
      parsedCheckCorrelativo,
    ],
    queryFn: () =>
      checkSaleNumberStatus({
        voucherType,
        series: effectiveSeriesForCheck,
        correlativo: parsedCheckCorrelativo,
      }),
    enabled: shouldCheckNumber,
    retry: false,
  });

  const numberCheck = numberCheckQuery.data;
  const isDuplicateBlocked = Boolean(numberCheck?.isDuplicate);
  const gapWarning = numberCheck?.warnings.find((w) => w.code === 'gap');

  const createMutation = useMutation({
    mutationFn: (body: Parameters<typeof createSaleItem>[0]) =>
      createSaleItem(body, idempotencyKey),
    onSuccess: (created) => {
      setIdempotencyKey(
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `sale-${crypto.randomUUID()}`
          : `sale-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      );
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({ queryKey: ['obligations'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['seller', 'today'] });
      queryClient.invalidateQueries({ queryKey: ['config', 'voucher-series'] });
      router.push(`/ventas/${created.id}?created=1`);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setFormError(err.message);
      } else {
        setFormError('No pudimos guardar la venta. Inténtalo de nuevo.');
      }
    },
  });

  const voidGapMutation = useMutation({
    mutationFn: async (missingNums: number[]) => {
      const results = [];
      for (const num of missingNums) {
        results.push(
          await voidGapSaleItem({
            voucherType,
            series: effectiveSeriesForCheck,
            correlativo: num,
            issueDate: issueDate || ctx?.today,
          }),
        );
      }
      return results;
    },
    onSuccess: (createdList) => {
      queryClient.invalidateQueries({ queryKey: ['sales'] });
      queryClient.invalidateQueries({
        queryKey: ['sales', 'check-number', voucherType, effectiveSeriesForCheck],
      });
      const last = createdList[createdList.length - 1];
      setGapMessage(
        `${copy.voidGapSuccessPrefix} ${last?.voucherNumber ?? formatVoucherId(effectiveSeriesForCheck, parsedCheckCorrelativo)}.`,
      );
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setFormError(err.message);
      } else {
        setFormError('No pudimos marcar el comprobante faltante como anulado.');
      }
    },
  });

  const invoiceNeedsRucError =
    voucherType === '01' && selectedCustomer !== null && selectedCustomer.documentType !== '6';

  const creditNeedsIdentifiedCustomerError =
    paymentCondition === 'credit' && (!selectedCustomer || selectedCustomer.documentType === '0');

  const thresholdWarning = useMemo(() => {
    if (!ctx?.unidentifiedBoletaThreshold || voucherType !== '03' || !selectedCustomer) return null;
    if (selectedCustomer.documentType !== '0') return null;
    const totalToCheck =
      currency === 'USD' ? penEquivalent : (derivedPreview?.total ?? amountInput.trim());
    if (!totalToCheck) return null;
    try {
      const totalMoney = Money.fromString(totalToCheck);
      const limitMoney = Money.fromString(ctx.unidentifiedBoletaThreshold);
      if (totalMoney.gte(limitMoney)) {
        return `${copy.unidentifiedBoletaHintPrefix} ${ctx.unidentifiedBoletaThreshold} ${copy.unidentifiedBoletaHintSuffix}`;
      }
    } catch {
      return null;
    }
    return null;
  }, [
    amountInput,
    ctx?.unidentifiedBoletaThreshold,
    currency,
    derivedPreview?.total,
    penEquivalent,
    selectedCustomer,
    voucherType,
  ]);

  function submitSale() {
    setFormError(null);
    if (!selectedCustomer) {
      setFormError('Selecciona un cliente para registrar la venta.');
      return;
    }
    if (invoiceNeedsRucError) {
      setFormError('Para emitir una factura, el cliente debe tener un RUC válido.');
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

    const effectiveIssueDate = origin === 'this_system' ? (ctx?.today ?? issueDate) : issueDate;

    let creditPayload:
      | {
          paymentCondition: 'credit';
          creditDueDate: string;
          installmentCount: number;
          installments: Array<{ dueDate: string; amount: string }>;
        }
      | { paymentCondition: 'cash' };

    if (paymentCondition === 'credit') {
      if (selectedCustomer.documentType === '0') {
        setFormError(copy.creditRequiresIdentifiedCustomer);
        return;
      }
      if (!creditDueDate) {
        setFormError('Ingresa la fecha límite de pago para ventas al crédito.');
        return;
      }
      if (effectiveIssueDate && creditDueDate < effectiveIssueDate) {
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
        if (
          (effectiveIssueDate && row.dueDate < effectiveIssueDate) ||
          row.dueDate > creditDueDate
        ) {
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

    if (origin === 'this_system') {
      if (!selectedSeriesObj) {
        setFormError(copy.seriesMissingWarning);
        return;
      }
      if (selectedSeriesObj.numberingMode === 'manual') {
        if (!Number.isInteger(parsedCheckCorrelativo) || parsedCheckCorrelativo < 1) {
          setFormError('Ingresa el número del comprobante para esta serie manual.');
          return;
        }
      }

      createMutation.mutate({
        origin: 'this_system',
        voucherType,
        voucherSeriesId: selectedSeriesObj.id,
        correlativo:
          selectedSeriesObj.numberingMode === 'manual' ? parsedCheckCorrelativo : undefined,
        counterpartyId: selectedCustomer.id,
        currency,
        exchangeRate: currency === 'USD' ? exchangeRate.trim() : undefined,
        amount: amountInput.trim(),
        includesIgv,
        ...creditPayload,
        notes: notes.trim() || undefined,
      });
      return;
    }

    // origin === 'external'
    const normalizedSeries = normalizeSeriesCode(externalSeries);
    if (!isValidSeriesCodeForType(voucherType, normalizedSeries)) {
      setFormError('Ingresa una serie válida de 4 caracteres para este tipo de comprobante.');
      return;
    }
    const corrNum = Number.parseInt(externalCorrelativo, 10);
    if (!Number.isInteger(corrNum) || corrNum < 1) {
      setFormError('Ingresa un número válido mayor o igual a 1.');
      return;
    }
    if (!issueDate) {
      setFormError('Ingresa la fecha de emisión del comprobante.');
      return;
    }

    createMutation.mutate({
      origin: 'external',
      voucherType,
      series: normalizedSeries,
      correlativo: corrNum,
      issueDate,
      sunatStatus,
      counterpartyId: selectedCustomer.id,
      currency,
      exchangeRate: currency === 'USD' ? exchangeRate.trim() : undefined,
      amount: amountInput.trim(),
      includesIgv,
      ...creditPayload,
      notes: notes.trim() || undefined,
    });
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    submitSale();
  }

  if (isReadOnly) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <Card className="space-y-4">
          <h1 className="text-xl font-bold text-foreground">{copy.readOnlyCannotCreateTitle}</h1>
          <p className="text-sm text-muted-foreground">{copy.readOnlyCannotCreateDescription}</p>
          <Link
            href="/ventas"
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
          href="/ventas"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{copy.backToListButton}</span>
        </Link>
      </div>

      {contextQuery.isLoading ? (
        <Card aria-busy="true">
          <div className="space-y-3 py-4">
            <div className="h-6 w-48 animate-pulse rounded bg-muted" />
            <div className="h-12 w-full animate-pulse rounded bg-muted" />
          </div>
        </Card>
      ) : (
        <form onSubmit={handleFormSubmit} className="space-y-6">
          {canLoadHistorical ? (
            <fieldset
              className="grid grid-cols-1 gap-2 rounded-xl border border-border bg-card p-1.5 sm:grid-cols-2"
              aria-label="Modo de registro"
            >
              <button
                type="button"
                onClick={() => {
                  setOrigin('this_system');
                  setFormError(null);
                  setGapMessage(null);
                }}
                className={`min-h-11 cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  origin === 'this_system'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-foreground hover:bg-muted'
                }`}
              >
                {copy.modeCurrentLabel}
              </button>
              <button
                type="button"
                onClick={() => {
                  setOrigin('external');
                  setFormError(null);
                  setGapMessage(null);
                }}
                className={`min-h-11 cursor-pointer rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  origin === 'external'
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-foreground hover:bg-muted'
                }`}
              >
                {copy.modeHistoricalLabel}
              </button>
            </fieldset>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Importe y moneda</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="sale-amount">
                    {includesIgv ? copy.totalInputLabel : copy.subtotalInputLabel}
                  </Label>
                  <div className="relative">
                    <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 font-mono text-base font-bold text-muted-foreground">
                      {currency === 'USD' ? 'US$' : 'S/'}
                    </span>
                    <Input
                      id="sale-amount"
                      type="text"
                      inputMode="decimal"
                      autoFocus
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
                  <Label htmlFor="sale-currency">{copy.currencyLabel}</Label>
                  <Select
                    id="sale-currency"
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
                    <Label htmlFor="sale-exchange-rate">{copy.exchangeRateLabel}</Label>
                    <Input
                      id="sale-exchange-rate"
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
                      {copy.penEquivalentLabel}
                    </span>
                    <span
                      data-testid="pen-equivalent"
                      className="mt-1 font-mono text-lg font-bold text-foreground tabular-nums"
                    >
                      {penEquivalent ? formatPenDisplay(penEquivalent) : 'S/ —'}
                    </span>
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label
                  htmlFor="sale-includes-igv"
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-semibold text-foreground"
                >
                  <input
                    id="sale-includes-igv"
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
                  <span>{showBreakdown ? copy.hideBreakdownButton : copy.showBreakdownButton}</span>
                  {showBreakdown ? (
                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>

              {showBreakdown ? (
                <dl
                  data-testid="igv-breakdown"
                  className="grid grid-cols-3 gap-3 rounded-lg border border-border bg-muted/40 p-3.5 text-sm"
                >
                  <div>
                    <dt className="text-xs font-semibold text-muted-foreground">
                      {copy.breakdownSubtotalLabel}
                    </dt>
                    <dd
                      data-testid="breakdown-subtotal"
                      className="mt-1 font-mono font-bold text-foreground tabular-nums"
                    >
                      {derivedPreview ? derivedPreview.subtotal : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-muted-foreground">
                      {copy.breakdownIgvLabel} ({igvPctLabel})
                    </dt>
                    <dd
                      data-testid="breakdown-igv"
                      className="mt-1 font-mono font-bold text-foreground tabular-nums"
                    >
                      {derivedPreview ? derivedPreview.igvAmount : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-muted-foreground">
                      {copy.breakdownTotalLabel}
                    </dt>
                    <dd
                      data-testid="breakdown-total"
                      className="mt-1 font-mono font-bold text-foreground tabular-nums"
                    >
                      {derivedPreview ? derivedPreview.total : '—'}
                    </dd>
                  </div>
                </dl>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{copy.customerLabel}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <CounterpartySelector
                kind="customer"
                selected={selectedCustomer}
                onSelect={handleCustomerSelect}
                allowQuickGeneric
                canCreate={me.role !== 'accountant'}
                canMarkDualRole={me.role === 'admin' || me.role === 'cashier'}
              />
              {invoiceNeedsRucError ? (
                <Alert tone="error">
                  Para emitir una factura, elige un cliente con RUC o cambia el comprobante a Boleta
                  de venta.
                </Alert>
              ) : null}
              {thresholdWarning ? <Alert tone="warning">{thresholdWarning}</Alert> : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Comprobante y numeración</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="sale-voucher-type">{copy.voucherTypeLabel}</Label>
                  <Select
                    id="sale-voucher-type"
                    value={voucherType}
                    onChange={(e) => {
                      setUserPickedVoucherType(true);
                      setVoucherType(e.target.value as VoucherType);
                      setGapMessage(null);
                    }}
                  >
                    {VOUCHER_TYPES.map((code) => (
                      <option key={code} value={code}>
                        {VOUCHER_TYPE_LABELS[code]}
                      </option>
                    ))}
                  </Select>
                </div>

                {origin === 'this_system' ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="sale-series-select">{copy.seriesLabel}</Label>
                    {activeSeriesForType.length > 0 ? (
                      <>
                        <Select
                          id="sale-series-select"
                          value={selectedSeriesId}
                          onChange={(e) => setSelectedSeriesId(e.target.value)}
                        >
                          {activeSeriesForType.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.series} · {s.numberingMode === 'auto' ? 'Automática' : 'Manual'}
                            </option>
                          ))}
                        </Select>
                        {selectedSeriesObj?.numberingMode === 'auto' ? (
                          <p className="text-xs font-medium text-muted-foreground">
                            {copy.seriesAutoHintPrefix}{' '}
                            <span className="font-mono font-bold text-foreground tabular-nums">
                              {formatVoucherId(
                                selectedSeriesObj.series,
                                selectedSeriesObj.nextCorrelativo,
                              )}
                            </span>
                          </p>
                        ) : null}
                      </>
                    ) : (
                      <Alert tone="warning" className="space-y-2">
                        <p>{copy.seriesMissingWarning}</p>
                        {me.role === 'admin' ? (
                          <Link
                            href="/configuracion/comprobantes"
                            className="inline-flex min-h-11 items-center rounded-lg border border-amber-800/40 bg-white px-3 py-1.5 text-sm font-semibold text-amber-950 hover:bg-amber-100"
                          >
                            {copy.goToSeriesConfigButton}
                          </Link>
                        ) : null}
                      </Alert>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <Label htmlFor="sale-issue-date">{copy.issueDateLabel}</Label>
                    <Input
                      id="sale-issue-date"
                      type="date"
                      max={ctx?.today}
                      value={issueDate}
                      onChange={(e) => setIssueDate(e.target.value)}
                    />
                  </div>
                )}
              </div>

              {origin === 'this_system' && selectedSeriesObj?.numberingMode === 'manual' ? (
                <div className="space-y-1.5">
                  <Label htmlFor="sale-manual-correlativo">{copy.numberLabel}</Label>
                  <Input
                    id="sale-manual-correlativo"
                    type="number"
                    min={1}
                    max={99999999}
                    value={manualCorrelativo}
                    onChange={(e) => {
                      setManualCorrelativo(e.target.value);
                      setGapMessage(null);
                    }}
                    placeholder={copy.numberPlaceholder}
                    className="font-mono tabular-nums"
                  />
                </div>
              ) : null}

              {origin === 'external' ? (
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="sale-external-series">{copy.seriesLabel}</Label>
                      <Input
                        id="sale-external-series"
                        value={externalSeries}
                        maxLength={4}
                        onChange={(e) => {
                          setExternalSeries(e.target.value.toUpperCase());
                          setGapMessage(null);
                        }}
                        placeholder={voucherType === '01' ? 'F001' : 'B001'}
                        className="font-mono uppercase"
                      />
                      {allSeriesForType.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {allSeriesForType.map((s) => (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => {
                                setExternalSeries(s.series);
                                setGapMessage(null);
                              }}
                              className="cursor-pointer rounded border border-border bg-muted px-2 py-0.5 font-mono text-xs font-semibold text-foreground hover:bg-secondary"
                            >
                              {s.series}
                              {s.isActive ? '' : ' (cerrada)'}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="sale-external-number">{copy.numberLabel}</Label>
                      <Input
                        id="sale-external-number"
                        type="number"
                        min={1}
                        max={99999999}
                        value={externalCorrelativo}
                        onChange={(e) => {
                          setExternalCorrelativo(e.target.value);
                          setGapMessage(null);
                        }}
                        placeholder={copy.numberPlaceholder}
                        className="font-mono tabular-nums"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="sale-sunat-status">{copy.sunatStatusLabel}</Label>
                      <Select
                        id="sale-sunat-status"
                        value={sunatStatus}
                        onChange={(e) => setSunatStatus(e.target.value as SunatStatus)}
                      >
                        {HISTORICAL_SUNAT_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {SUNAT_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                </div>
              ) : null}

              {gapMessage ? (
                <Alert tone="success" className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{gapMessage}</span>
                </Alert>
              ) : null}

              {numberCheckQuery.isFetching ? (
                <p className="text-xs text-muted-foreground">{copy.checkingNumberLabel}</p>
              ) : null}

              {isDuplicateBlocked && numberCheck?.blockingError ? (
                <Alert tone="error" data-testid="duplicate-blocking-alert">
                  <p className="font-bold">{copy.duplicateBlockingTitle}</p>
                  <p className="mt-1">{numberCheck.blockingError}</p>
                </Alert>
              ) : null}

              {!isDuplicateBlocked && numberCheck && numberCheck.warnings.length > 0 ? (
                <Alert tone="warning" data-testid="number-warnings-alert" className="space-y-3">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <div className="space-y-1">
                      <p className="font-bold">{copy.warningsTitle}</p>
                      <ul className="space-y-1 text-sm">
                        {numberCheck.warnings.map((warning) => (
                          <li key={`${warning.code}-${warning.message}`}>{warning.message}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {gapWarning ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={submitSale}
                        disabled={createMutation.isPending}
                      >
                        {copy.historicalLoadAnywayButton}
                      </Button>

                      {me.role === 'admin' &&
                      gapWarning.missingCorrelativos &&
                      gapWarning.missingCorrelativos.length > 0 ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={voidGapMutation.isPending}
                          onClick={() =>
                            voidGapMutation.mutate(gapWarning.missingCorrelativos ?? [])
                          }
                        >
                          {voidGapMutation.isPending
                            ? copy.historicalVoidingGapButton
                            : copy.historicalVoidGapButton}
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                </Alert>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="sale-notes">{copy.notesLabel}</Label>
                <Input
                  id="sale-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={copy.notesPlaceholder}
                />
              </div>
            </CardContent>
          </Card>

          <CreditScheduleEditor
            condition={paymentCondition}
            onConditionChange={setPaymentCondition}
            totalAmount={derivedPreview?.total ?? null}
            currency={currency}
            issueDate={origin === 'this_system' ? (ctx?.today ?? issueDate) : issueDate}
            creditDueDate={creditDueDate}
            onCreditDueDateChange={setCreditDueDate}
            installmentCount={installmentCount}
            onInstallmentCountChange={setInstallmentCount}
            rows={installmentRows}
            onRowsChange={setInstallmentRows}
            disabledCreditReason={
              creditNeedsIdentifiedCustomerError ? copy.creditRequiresIdentifiedCustomer : null
            }
            cashNotice={copy.cashEmitNotice}
          />

          {formError ? <Alert tone="error">{formError}</Alert> : null}

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <Link
              href="/ventas"
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
            >
              Cancelar
            </Link>
            <Button
              type="submit"
              data-testid="sale-submit-button"
              disabled={
                createMutation.isPending ||
                isDuplicateBlocked ||
                invoiceNeedsRucError ||
                creditNeedsIdentifiedCustomerError ||
                (origin === 'this_system' && !selectedSeriesObj)
              }
              className="text-base"
            >
              {createMutation.isPending ? copy.submittingButton : copy.submitButton}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
