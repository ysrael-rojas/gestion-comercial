'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import {
  buildInstallmentScheduleByDueDate,
  type InstallmentScheduleItem,
  Money,
} from '@gestion-comercial/domain';
import {
  Alert,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@gestion-comercial/ui-web';
import { CalendarClock, Wallet } from 'lucide-react';
import { useEffect, useRef } from 'react';

interface CreditScheduleEditorProps {
  condition: 'cash' | 'credit';
  onConditionChange: (next: 'cash' | 'credit') => void;
  totalAmount: string | null;
  currency: 'PEN' | 'USD';
  issueDate: string;
  creditDueDate: string;
  onCreditDueDateChange: (next: string) => void;
  installmentCount: number;
  onInstallmentCountChange: (next: number) => void;
  rows: InstallmentScheduleItem[];
  onRowsChange: (next: InstallmentScheduleItem[]) => void;
  disabledCreditReason?: string | null;
  cashNotice: string;
}

function formatAmountDisplay(amount: string, currency: 'PEN' | 'USD'): string {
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

function computeSchedule(
  nextTotal: string | null,
  nextCount: number,
  nextIssueDate: string,
  nextFinalDueDate: string,
): InstallmentScheduleItem[] | null {
  if (
    !nextTotal ||
    !/^\d{4}-\d{2}-\d{2}$/.test(nextIssueDate) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(nextFinalDueDate)
  ) {
    return null;
  }
  if (nextFinalDueDate < nextIssueDate) {
    return null;
  }
  try {
    return buildInstallmentScheduleByDueDate({
      total: nextTotal,
      count: nextCount,
      issueDate: nextIssueDate,
      finalDueDate: nextFinalDueDate,
    });
  } catch {
    return null;
  }
}

export function CreditScheduleEditor({
  condition,
  onConditionChange,
  totalAmount,
  currency,
  issueDate,
  creditDueDate,
  onCreditDueDateChange,
  installmentCount,
  onInstallmentCountChange,
  rows,
  onRowsChange,
  disabledCreditReason,
  cashNotice,
}: CreditScheduleEditorProps) {
  const effectiveIssueDate = issueDate || new Date().toISOString().slice(0, 10);
  const onRowsChangeRef = useRef(onRowsChange);
  onRowsChangeRef.current = onRowsChange;
  const onCreditDueDateChangeRef = useRef(onCreditDueDateChange);
  onCreditDueDateChangeRef.current = onCreditDueDateChange;

  function recalculate(
    nextTotal: string | null,
    nextCount: number,
    nextIssueDate: string,
    nextFinalDueDate: string,
  ) {
    const schedule = computeSchedule(nextTotal, nextCount, nextIssueDate, nextFinalDueDate);
    if (schedule) {
      onRowsChange(schedule);
    }
  }

  useEffect(() => {
    if (condition !== 'credit') return;
    if (!creditDueDate || creditDueDate < effectiveIssueDate) {
      onCreditDueDateChangeRef.current(effectiveIssueDate);
      const schedule = computeSchedule(
        totalAmount,
        installmentCount,
        effectiveIssueDate,
        effectiveIssueDate,
      );
      if (schedule) {
        onRowsChangeRef.current(schedule);
      }
      return;
    }
    const schedule = computeSchedule(
      totalAmount,
      installmentCount,
      effectiveIssueDate,
      creditDueDate,
    );
    if (schedule) {
      onRowsChangeRef.current(schedule);
    }
  }, [condition, totalAmount, installmentCount, effectiveIssueDate, creditDueDate]);

  const rowsSum = rows.reduce((acc, row) => {
    try {
      const m = Money.fromString(row.amount.trim());
      return m.isPositive() ? acc.add(m) : acc;
    } catch {
      return acc;
    }
  }, Money.zero());

  const totalMatches =
    totalAmount !== null &&
    (() => {
      try {
        return rowsSum.equals(Money.fromString(totalAmount));
      } catch {
        return false;
      }
    })();

  return (
    <Card>
      <CardHeader>
        <CardTitle>{UI_COPY.sales.paymentConditionLabel}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <fieldset
          className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-muted/40 p-1.5"
          aria-label={UI_COPY.sales.paymentConditionLabel}
        >
          <button
            type="button"
            data-testid="payment-condition-cash"
            onClick={() => onConditionChange('cash')}
            className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              condition === 'cash'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-foreground hover:bg-muted'
            }`}
          >
            <Wallet className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Contado</span>
          </button>

          <button
            type="button"
            data-testid="payment-condition-credit"
            onClick={() => onConditionChange('credit')}
            className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              condition === 'credit'
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-foreground hover:bg-muted'
            }`}
          >
            <CalendarClock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Crédito</span>
          </button>
        </fieldset>

        {condition === 'cash' ? (
          <Alert tone="info" data-testid="cash-condition-notice">
            {cashNotice}
          </Alert>
        ) : (
          <div className="space-y-4 rounded-xl border border-primary/30 bg-primary/5 p-4">
            {disabledCreditReason ? <Alert tone="warning">{disabledCreditReason}</Alert> : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="credit-installments-count">
                  {UI_COPY.sales.installmentsCountLabel}
                </Label>
                <div className="flex flex-wrap items-center gap-2">
                  {[1, 2, 3, 4].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      data-testid={`credit-preset-${preset}`}
                      onClick={() => {
                        onInstallmentCountChange(preset);
                        recalculate(totalAmount, preset, effectiveIssueDate, creditDueDate);
                      }}
                      className={`min-h-11 min-w-11 cursor-pointer rounded-lg border px-3 py-2 text-sm font-semibold ${
                        installmentCount === preset
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-card text-foreground hover:bg-muted'
                      }`}
                    >
                      {preset} {preset === 1 ? 'cuota' : 'cuotas'}
                    </button>
                  ))}
                  <Input
                    id="credit-installments-count"
                    data-testid="credit-installments-input"
                    type="number"
                    min={1}
                    max={60}
                    value={installmentCount}
                    onChange={(e) => {
                      const next = Math.max(1, Math.min(60, Number(e.target.value) || 1));
                      onInstallmentCountChange(next);
                      recalculate(totalAmount, next, effectiveIssueDate, creditDueDate);
                    }}
                    className="h-11 w-20 text-center font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="credit-due-date">{UI_COPY.sales.creditDueDateLabel}</Label>
                <Input
                  id="credit-due-date"
                  data-testid="credit-due-date-input"
                  type="date"
                  min={effectiveIssueDate}
                  value={creditDueDate}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    onCreditDueDateChange(nextDate);
                    recalculate(totalAmount, installmentCount, effectiveIssueDate, nextDate);
                  }}
                  className="min-h-11"
                />
              </div>
            </div>

            {rows.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
                  {UI_COPY.sales.scheduleTitle}
                </p>

                {rows.map((row, idx) => (
                  <div
                    key={row.installmentNumber}
                    data-testid={`credit-installment-row-${idx}`}
                    className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-card p-2.5 sm:grid-cols-12 sm:items-center"
                  >
                    <span className="text-sm font-bold text-foreground sm:col-span-3">
                      {UI_COPY.credit.installmentPrefix} {row.installmentNumber}
                    </span>
                    <div className="sm:col-span-5">
                      <Input
                        type="date"
                        min={effectiveIssueDate}
                        max={creditDueDate || undefined}
                        aria-label={`${UI_COPY.credit.installmentPrefix} ${row.installmentNumber} ${UI_COPY.credit.dueDateColumnLabel}`}
                        value={row.dueDate}
                        onChange={(e) =>
                          onRowsChange(
                            rows.map((item, rowIdx) =>
                              rowIdx === idx ? { ...item, dueDate: e.target.value } : item,
                            ),
                          )
                        }
                        className="min-h-11"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <Input
                        inputMode="decimal"
                        aria-label={`${UI_COPY.credit.installmentPrefix} ${row.installmentNumber} monto`}
                        value={row.amount}
                        onChange={(e) =>
                          onRowsChange(
                            rows.map((item, rowIdx) =>
                              rowIdx === idx ? { ...item, amount: e.target.value } : item,
                            ),
                          )
                        }
                        className="min-h-11 text-right font-mono tabular-nums"
                      />
                    </div>
                  </div>
                ))}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-sm">
                  <span className="text-xs font-semibold text-muted-foreground">
                    {UI_COPY.credit.noCashNotice}
                  </span>
                  <span
                    className={`font-mono font-bold tabular-nums ${
                      totalMatches ? 'text-foreground' : 'text-destructive'
                    }`}
                  >
                    {UI_COPY.credit.installmentsSumLabel}:{' '}
                    {formatAmountDisplay(rowsSum.toFixed(), currency)}
                  </span>
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Ingresa un total válido para calcular automáticamente el cronograma de cuotas.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
