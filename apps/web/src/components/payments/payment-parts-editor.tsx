'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import type { PaymentMethod } from '@gestion-comercial/domain';
import { Alert, Button, Input, Label, Select } from '@gestion-comercial/ui-web';
import { HelpCircle, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import type { AccountWithBalance, MeResponse, PaymentMethodConfigItem } from '../../lib/api';
import { formatMoney } from '../../lib/format';
import { PaymentMethodIcon } from './payment-method-icon';
import type { DraftPaymentPart } from './use-payment-methods-and-accounts';

interface PaymentPartsEditorProps {
  idPrefix: string;
  currency: 'PEN' | 'USD';
  isOutgoing: boolean;
  me: MeResponse;
  canReadAccounts: boolean;
  enabledMethods: PaymentMethodConfigItem[];
  parts: DraftPaymentPart[];
  singleAmountReadOnly?: boolean;
  bankingLawRequiresBank: boolean;
  bankingLawThresholdAmount: string | null;
  compatibleAccountsForMethod: (method: PaymentMethod) => AccountWithBalance[];
  isMethodAvailable: (item: PaymentMethodConfigItem) => boolean;
  onAddPart: () => void;
  onRemovePart: (index: number) => void;
  onMethodChange: (index: number, nextMethod: PaymentMethod) => void;
  onAmountChange: (index: number, value: string) => void;
  onAccountChange: (index: number, accountId: string) => void;
  onReferenceChange: (index: number, value: string) => void;
  addButtonTestId: string;
  singleAmountInputId: string;
  singleAmountTestId: string;
  singleMethodTestId: (method: PaymentMethod) => string;
  singleAccountInputId: string;
  singleAccountTestId?: string;
  singleRefInputId: string;
  partRowTestIdPrefix?: string;
  maxParts?: number;
}

export function PaymentPartsEditor({
  idPrefix,
  currency,
  isOutgoing,
  me,
  canReadAccounts,
  enabledMethods,
  parts,
  singleAmountReadOnly = false,
  bankingLawRequiresBank,
  bankingLawThresholdAmount,
  compatibleAccountsForMethod,
  isMethodAvailable,
  onAddPart,
  onRemovePart,
  onMethodChange,
  onAmountChange,
  onAccountChange,
  onReferenceChange,
  addButtonTestId,
  singleAmountInputId,
  singleAmountTestId,
  singleMethodTestId,
  singleAccountInputId,
  singleAccountTestId,
  singleRefInputId,
  partRowTestIdPrefix,
  maxParts = 5,
}: PaymentPartsEditorProps) {
  const copy = UI_COPY.recordPayment;
  const purchasesCopy = UI_COPY.purchases;
  const obligationsCopy = UI_COPY.obligations;
  const [showBankingReason, setShowBankingReason] = useState(false);
  const bankingReasonId = useId();
  const currencyPrefix = currency === 'USD' ? 'US$' : 'S/';

  if (parts.length === 1 && parts[0]) {
    const firstPart = parts[0];
    const compat = compatibleAccountsForMethod(firstPart.method);
    const activeCfg = enabledMethods.find((m) => m.method === firstPart.method);
    const hasBlockedByLaw =
      bankingLawRequiresBank && enabledMethods.some((m) => !m.isBankingLawCompliant);

    return (
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor={singleAmountInputId}>Importe ({currency})</Label>
          <Input
            id={singleAmountInputId}
            data-testid={singleAmountTestId}
            inputMode="decimal"
            readOnly={singleAmountReadOnly}
            value={firstPart.amount}
            onChange={(e) => onAmountChange(0, e.target.value)}
            className="font-mono text-lg font-bold tabular-nums"
            required
          />
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label>
              {isOutgoing ? purchasesCopy.paymentMethodLabel : UI_COPY.collect.methodQuestion}
            </Label>
            {parts.length < maxParts ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid={addButtonTestId}
                onClick={onAddPart}
                className="min-h-11 sm:min-h-10"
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
              const selected = firstPart.method === item.method;
              const blockedByBankingLaw = bankingLawRequiresBank && !item.isBankingLawCompliant;
              return (
                <button
                  key={item.method}
                  type="button"
                  data-testid={singleMethodTestId(item.method)}
                  disabled={!available}
                  aria-describedby={blockedByBankingLaw ? bankingReasonId : undefined}
                  onClick={() => onMethodChange(0, item.method)}
                  className={`flex min-h-11 items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm font-semibold transition-colors ${
                    !available
                      ? 'cursor-not-allowed border-border bg-muted text-muted-foreground opacity-70'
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

          {hasBlockedByLaw ? (
            <div className="rounded-lg border border-amber-200/90 bg-amber-50/70 px-3 py-2 text-xs text-amber-950">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p id={bankingReasonId}>
                  Efectivo no disponible desde{' '}
                  <strong className="font-mono">
                    {currencyPrefix} {bankingLawThresholdAmount ?? '2,000.00'}
                  </strong>
                  .
                </p>
                <button
                  type="button"
                  aria-expanded={showBankingReason}
                  aria-controls={`${bankingReasonId}-detail`}
                  onClick={() => setShowBankingReason((prev) => !prev)}
                  className="inline-flex min-h-9 cursor-pointer items-center gap-1 rounded px-2 font-semibold text-amber-900 underline underline-offset-2 hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>¿Por qué?</span>
                </button>
              </div>
              {showBankingReason ? (
                <p
                  id={`${bankingReasonId}-detail`}
                  className="mt-1.5 leading-relaxed text-amber-900"
                >
                  La normativa de bancarización (Ley 28194) exige que los pagos iguales o mayores a{' '}
                  {currencyPrefix} {bankingLawThresholdAmount ?? '2,000.00'} se realicen por banco,
                  Yape, Plin o tarjeta para que sean válidos tributariamente.
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        {canReadAccounts && compat.length > 0 ? (
          <div className="space-y-1.5">
            <Label htmlFor={singleAccountInputId}>
              {isOutgoing ? purchasesCopy.accountLabel : 'Cuenta destino'}
            </Label>
            <Select
              id={singleAccountInputId}
              data-testid={singleAccountTestId}
              value={firstPart.accountId}
              onChange={(e) => onAccountChange(0, e.target.value)}
            >
              {compat.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({formatMoney(acc.balance, currency)})
                </option>
              ))}
            </Select>
          </div>
        ) : null}

        {activeCfg?.requiresReference ? (
          <div className="space-y-1.5">
            <Label htmlFor={singleRefInputId}>{purchasesCopy.referenceLabel}</Label>
            <Input
              id={singleRefInputId}
              value={firstPart.referenceNumber}
              onChange={(e) => onReferenceChange(0, e.target.value)}
              placeholder={purchasesCopy.referencePlaceholder}
              required
            />
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-foreground">{obligationsCopy.dialogPartsTitle}</p>
        {parts.length < maxParts ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid={addButtonTestId}
            onClick={onAddPart}
            className="min-h-11 sm:min-h-10"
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
            data-testid={partRowTestIdPrefix ? `${partRowTestIdPrefix}-${idx}` : undefined}
            className="space-y-2.5 rounded-xl border border-border bg-muted/40 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-muted-foreground uppercase">
                Medio #{idx + 1}
              </span>
              <button
                type="button"
                onClick={() => onRemovePart(idx)}
                className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-destructive hover:bg-destructive/10 focus-visible:outline-2 focus-visible:outline-ring sm:min-h-9"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{copy.removePartButton}</span>
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor={`${idPrefix}-method-${idx}`}>Forma de pago</Label>
                <Select
                  id={`${idPrefix}-method-${idx}`}
                  value={part.method}
                  onChange={(e) => onMethodChange(idx, e.target.value as PaymentMethod)}
                >
                  {availMethods.map((m) => (
                    <option key={m.method} value={m.method}>
                      {m.effectiveLabel}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1">
                <Label htmlFor={`${idPrefix}-amount-${idx}`}>Importe ({currency})</Label>
                <Input
                  id={`${idPrefix}-amount-${idx}`}
                  inputMode="decimal"
                  value={part.amount}
                  onChange={(e) => onAmountChange(idx, e.target.value)}
                  className="text-right font-mono tabular-nums"
                  required
                />
              </div>
            </div>

            {canReadAccounts && compat.length > 0 ? (
              <div className="space-y-1">
                <Label htmlFor={`${idPrefix}-account-${idx}`}>
                  {isOutgoing ? purchasesCopy.accountLabel : 'Cuenta destino'}
                </Label>
                <Select
                  id={`${idPrefix}-account-${idx}`}
                  value={part.accountId}
                  onChange={(e) => onAccountChange(idx, e.target.value)}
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
                <Label htmlFor={`${idPrefix}-ref-${idx}`}>{purchasesCopy.referenceLabel}</Label>
                <Input
                  id={`${idPrefix}-ref-${idx}`}
                  value={part.referenceNumber}
                  onChange={(e) => onReferenceChange(idx, e.target.value)}
                  placeholder={purchasesCopy.referencePlaceholder}
                  required
                />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
