'use client';

import { Input, Label, Select } from '@gestion-comercial/ui-web';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { currencySymbol, formatIgvPercentageLabel, formatMoneyNumber } from '../../lib/format';
import { CurrencyExchangeBox } from './currency-exchange-box';

export interface VoucherAmountPreview {
  subtotal: string;
  igvAmount: string;
  total: string;
}

export interface VoucherAmountLabels {
  totalInput: string;
  subtotalInput: string;
  currency: string;
  exchangeRate: string;
  exchangeRatePlaceholder: string;
  penEquivalent: string;
  includesIgv: string;
  showBreakdown: string;
  hideBreakdown: string;
  breakdownSubtotal: string;
  breakdownIgv: string;
  breakdownTotal: string;
}

export interface VoucherAmountTestIds {
  amountInput?: string;
  penEquivalent?: string;
  breakdown?: string;
  breakdownSubtotal?: string;
  breakdownIgv?: string;
  breakdownTotal?: string;
}

export interface VoucherAmountSectionProps {
  idPrefix: string;
  amountInput: string;
  onAmountChange: (value: string) => void;
  currency: 'PEN' | 'USD';
  onCurrencyChange: (value: 'PEN' | 'USD') => void;
  exchangeRate: string;
  onExchangeRateChange: (value: string) => void;
  penEquivalent: string | null;
  includesIgv: boolean;
  onIncludesIgvChange: (checked: boolean) => void;
  showBreakdown: boolean;
  onToggleBreakdown: () => void;
  derivedPreview: VoucherAmountPreview | null;
  igvRate: string;
  autoFocusAmount?: boolean;
  labels: VoucherAmountLabels;
  testIds?: VoucherAmountTestIds;
}

export function VoucherAmountSection({
  idPrefix,
  amountInput,
  onAmountChange,
  currency,
  onCurrencyChange,
  exchangeRate,
  onExchangeRateChange,
  penEquivalent,
  includesIgv,
  onIncludesIgvChange,
  showBreakdown,
  onToggleBreakdown,
  derivedPreview,
  igvRate,
  autoFocusAmount = false,
  labels,
  testIds,
}: VoucherAmountSectionProps) {
  const igvPctLabel = formatIgvPercentageLabel(igvRate);
  const symbol = currencySymbol(currency);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor={`${idPrefix}-amount`}>
            {includesIgv ? labels.totalInput : labels.subtotalInput}
          </Label>
          <div className="relative">
            <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 font-mono text-base font-bold text-muted-foreground">
              {symbol}
            </span>
            <Input
              id={`${idPrefix}-amount`}
              data-testid={testIds?.amountInput}
              type="text"
              inputMode="decimal"
              autoFocus={autoFocusAmount}
              value={amountInput}
              onChange={(event) => onAmountChange(event.target.value)}
              placeholder="0.00"
              className="min-h-11 pl-12 font-mono text-xl font-bold tabular-nums"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-currency`}>{labels.currency}</Label>
          <Select
            id={`${idPrefix}-currency`}
            value={currency}
            onChange={(event) => onCurrencyChange(event.target.value as 'PEN' | 'USD')}
            className="min-h-11"
          >
            <option value="PEN">Soles (PEN)</option>
            <option value="USD">Dólares (USD)</option>
          </Select>
        </div>
      </div>

      {currency === 'USD' ? (
        <CurrencyExchangeBox
          id={`${idPrefix}-exchange-rate`}
          exchangeRate={exchangeRate}
          onExchangeRateChange={onExchangeRateChange}
          penEquivalent={penEquivalent}
          exchangeRateLabel={labels.exchangeRate}
          exchangeRatePlaceholder={labels.exchangeRatePlaceholder}
          penEquivalentLabel={labels.penEquivalent}
          equivalentTestId={testIds?.penEquivalent}
        />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label
          htmlFor={`${idPrefix}-includes-igv`}
          className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-semibold text-foreground"
        >
          <input
            id={`${idPrefix}-includes-igv`}
            type="checkbox"
            checked={includesIgv}
            onChange={(event) => onIncludesIgvChange(event.target.checked)}
            className="size-5 rounded border-input text-primary focus:ring-ring"
          />
          <span>{labels.includesIgv}</span>
        </label>

        <button
          type="button"
          aria-expanded={showBreakdown}
          onClick={onToggleBreakdown}
          className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold text-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span>{showBreakdown ? labels.hideBreakdown : labels.showBreakdown}</span>
          {showBreakdown ? (
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>

      {showBreakdown ? (
        <dl
          data-testid={testIds?.breakdown}
          className="grid grid-cols-3 gap-3 rounded-lg border border-border bg-muted/40 p-3.5 text-sm"
        >
          <div>
            <dt className="text-xs font-semibold text-muted-foreground">
              {labels.breakdownSubtotal}
            </dt>
            <dd
              data-testid={testIds?.breakdownSubtotal}
              className="mt-1 font-mono font-bold text-foreground tabular-nums"
            >
              {derivedPreview ? formatMoneyNumber(derivedPreview.subtotal) : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-muted-foreground">
              {labels.breakdownIgv} ({igvPctLabel})
            </dt>
            <dd
              data-testid={testIds?.breakdownIgv}
              className="mt-1 font-mono font-bold text-foreground tabular-nums"
            >
              {derivedPreview ? formatMoneyNumber(derivedPreview.igvAmount) : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-semibold text-muted-foreground">{labels.breakdownTotal}</dt>
            <dd
              data-testid={testIds?.breakdownTotal}
              className="mt-1 font-mono font-bold text-foreground tabular-nums"
            >
              {derivedPreview ? formatMoneyNumber(derivedPreview.total) : '—'}
            </dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}
