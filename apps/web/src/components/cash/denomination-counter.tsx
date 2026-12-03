'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import {
  calculateDenominationTotal,
  type DenominationCounts,
  Money,
  PEN_BILL_DENOMINATIONS,
  PEN_COIN_DENOMINATIONS,
} from '@gestion-comercial/domain';
import { Button, Input } from '@gestion-comercial/ui-web';
import { Minus, Plus } from 'lucide-react';
import type { RefObject } from 'react';

interface DenominationCounterProps {
  counts: DenominationCounts;
  currency: 'PEN' | 'USD';
  onChange: (next: DenominationCounts) => void;
  disabled?: boolean;
  firstInputRef?: RefObject<HTMLInputElement | null>;
}

function formatSymbol(currency: 'PEN' | 'USD'): string {
  return currency === 'USD' ? 'US$' : 'S/';
}

function parseNonNegativeInt(raw: string): number {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return 0;
  const parsed = Number.parseInt(digits, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.min(parsed, 1_000_000);
}

export function DenominationCounter({
  counts,
  currency,
  onChange,
  disabled = false,
  firstInputRef,
}: DenominationCounterProps) {
  const symbol = formatSymbol(currency);
  const totals = calculateDenominationTotal(counts);

  function updateBill(denom: (typeof PEN_BILL_DENOMINATIONS)[number], value: number) {
    onChange({
      ...counts,
      billetes: {
        ...counts.billetes,
        [denom]: Math.max(0, Math.min(value, 1_000_000)),
      },
    });
  }

  function updateCoin(denom: (typeof PEN_COIN_DENOMINATIONS)[number], value: number) {
    onChange({
      ...counts,
      monedas: {
        ...counts.monedas,
        [denom]: Math.max(0, Math.min(value, 1_000_000)),
      },
    });
  }

  return (
    <div className="space-y-5">
      <section aria-labelledby="cash-bills-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="cash-bills-heading" className="text-base font-bold text-foreground">
            {UI_COPY.cash.billsGroupLabel}
          </h3>
          <span className="font-mono text-sm font-semibold text-muted-foreground tabular-nums">
            {UI_COPY.cash.billsSubtotalLabel}: {symbol} {totals.billsTotal.toFixed()}
          </span>
        </div>

        <div className="divide-y divide-border rounded-xl border border-border bg-card">
          {PEN_BILL_DENOMINATIONS.map((denom, idx) => {
            const qty = counts.billetes[denom];
            const subtotal = Money.fromString(denom).mul(qty).toFixed();
            const inputId = `denom-bill-${denom}`;

            return (
              <div
                key={denom}
                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4"
              >
                <label
                  htmlFor={inputId}
                  className="min-w-20 font-mono text-base font-bold text-foreground tabular-nums"
                >
                  {symbol} {denom}
                </label>

                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={disabled || qty <= 0}
                    onClick={() => updateBill(denom, qty - 1)}
                    aria-label={`Quitar 1 billete de ${symbol} ${denom}`}
                    className="min-h-11 min-w-11 px-0"
                  >
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Input
                    ref={idx === 0 ? firstInputRef : undefined}
                    id={inputId}
                    data-testid={`denom-bill-${denom}`}
                    type="text"
                    inputMode="numeric"
                    aria-label={`Cantidad de billetes de ${symbol} ${denom}`}
                    value={qty === 0 ? '' : String(qty)}
                    placeholder="0"
                    disabled={disabled}
                    onChange={(e) => updateBill(denom, parseNonNegativeInt(e.target.value))}
                    className="min-h-11 w-20 text-center font-mono text-base font-bold tabular-nums"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => updateBill(denom, qty + 1)}
                    aria-label={`Agregar 1 billete de ${symbol} ${denom}`}
                    className="min-h-11 min-w-11 px-0"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>

                <span className="min-w-28 text-right font-mono text-base font-semibold text-foreground tabular-nums">
                  {symbol} {subtotal}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="cash-coins-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="cash-coins-heading" className="text-base font-bold text-foreground">
            {UI_COPY.cash.coinsGroupLabel}
          </h3>
          <span className="font-mono text-sm font-semibold text-muted-foreground tabular-nums">
            {UI_COPY.cash.coinsSubtotalLabel}: {symbol} {totals.coinsTotal.toFixed()}
          </span>
        </div>

        <div className="divide-y divide-border rounded-xl border border-border bg-card">
          {PEN_COIN_DENOMINATIONS.map((denom) => {
            const qty = counts.monedas[denom];
            const subtotal = Money.fromString(denom).mul(qty).toFixed();
            const safeTestId = denom.replace('.', '_');
            const inputId = `denom-coin-${safeTestId}`;

            return (
              <div
                key={denom}
                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4"
              >
                <label
                  htmlFor={inputId}
                  className="min-w-20 font-mono text-base font-bold text-foreground tabular-nums"
                >
                  {symbol} {denom}
                </label>

                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={disabled || qty <= 0}
                    onClick={() => updateCoin(denom, qty - 1)}
                    aria-label={`Quitar 1 moneda de ${symbol} ${denom}`}
                    className="min-h-11 min-w-11 px-0"
                  >
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </Button>
                  <Input
                    id={inputId}
                    data-testid={`denom-coin-${safeTestId}`}
                    type="text"
                    inputMode="numeric"
                    aria-label={`Cantidad de monedas de ${symbol} ${denom}`}
                    value={qty === 0 ? '' : String(qty)}
                    placeholder="0"
                    disabled={disabled}
                    onChange={(e) => updateCoin(denom, parseNonNegativeInt(e.target.value))}
                    className="min-h-11 w-20 text-center font-mono text-base font-bold tabular-nums"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => updateCoin(denom, qty + 1)}
                    aria-label={`Agregar 1 moneda de ${symbol} ${denom}`}
                    className="min-h-11 min-w-11 px-0"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>

                <span className="min-w-28 text-right font-mono text-base font-semibold text-foreground tabular-nums">
                  {symbol} {subtotal}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      <div className="flex items-center justify-between rounded-xl border-2 border-primary/25 bg-primary/5 px-4 py-3.5">
        <span className="text-base font-bold text-foreground">
          {UI_COPY.cash.countedTotalLabel}
        </span>
        <span
          data-testid="counted-total-value"
          className="font-mono text-2xl font-bold tracking-tight text-foreground tabular-nums"
        >
          {symbol} {totals.total.toFixed()}
        </span>
      </div>
    </div>
  );
}
