'use client';

import { Input, Label } from '@gestion-comercial/ui-web';
import { formatPen } from '../../lib/format';

export interface CurrencyExchangeBoxProps {
  id: string;
  exchangeRate: string;
  onExchangeRateChange: (value: string) => void;
  penEquivalent: string | null;
  exchangeRateLabel: string;
  exchangeRatePlaceholder: string;
  penEquivalentLabel: string;
  equivalentTestId?: string;
}

export function CurrencyExchangeBox({
  id,
  exchangeRate,
  onExchangeRateChange,
  penEquivalent,
  exchangeRateLabel,
  exchangeRatePlaceholder,
  penEquivalentLabel,
  equivalentTestId,
}: CurrencyExchangeBoxProps) {
  return (
    <div className="grid gap-4 rounded-lg border border-blue-200 bg-blue-50/50 p-3.5 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor={id}>{exchangeRateLabel}</Label>
        <Input
          id={id}
          type="text"
          inputMode="decimal"
          value={exchangeRate}
          onChange={(event) => onExchangeRateChange(event.target.value)}
          placeholder={exchangeRatePlaceholder}
          className="min-h-11 font-mono tabular-nums"
        />
      </div>
      <div className="flex flex-col justify-center">
        <span className="text-xs font-semibold text-muted-foreground uppercase">
          {penEquivalentLabel}
        </span>
        <span
          data-testid={equivalentTestId}
          className="mt-1 font-mono text-lg font-bold text-foreground tabular-nums"
        >
          {penEquivalent ? formatPen(penEquivalent) : 'S/ —'}
        </span>
      </div>
    </div>
  );
}
