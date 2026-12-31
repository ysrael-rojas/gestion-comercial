'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import type { CashDifferenceResult, DenominationCounts, Money } from '@gestion-comercial/domain';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Separator,
  Textarea,
} from '@gestion-comercial/ui-web';
import { AlertTriangle, CheckCircle2, Info, Lock } from 'lucide-react';
import type { RefObject } from 'react';
import { DenominationCounter } from './denomination-counter';

export interface CloseCashSessionPanelProps {
  currency: 'PEN' | 'USD';
  sessionSymbol: string;
  expectedAmount: string;
  counts: DenominationCounts;
  countedTotal: Money;
  diffResult: CashDifferenceResult;
  registerAdjustment: boolean;
  onRegisterAdjustmentChange: (checked: boolean) => void;
  adjustmentReason: string;
  onAdjustmentReasonChange: (value: string) => void;
  closingNote: string;
  onClosingNoteChange: (value: string) => void;
  canApproveAdjustment: boolean;
  isPending: boolean;
  firstInputRef: RefObject<HTMLInputElement | null>;
  onCountsChange: (next: DenominationCounts) => void;
  onSubmit: (event: React.FormEvent) => void;
}

export function CloseCashSessionPanel({
  currency,
  sessionSymbol,
  expectedAmount,
  counts,
  countedTotal,
  diffResult,
  registerAdjustment,
  onRegisterAdjustmentChange,
  adjustmentReason,
  onAdjustmentReasonChange,
  closingNote,
  onClosingNoteChange,
  canApproveAdjustment,
  isPending,
  firstInputRef,
  onCountsChange,
  onSubmit,
}: CloseCashSessionPanelProps) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl">{UI_COPY.cash.countingTitle}</CardTitle>
        <CardDescription>{UI_COPY.cash.countingSubtitle}</CardDescription>
      </CardHeader>
      <Separator />
      <CardContent className="pt-5">
        <form onSubmit={onSubmit} className="space-y-6">
          <DenominationCounter
            counts={counts}
            currency={currency}
            onChange={onCountsChange}
            disabled={isPending}
            firstInputRef={firstInputRef}
          />

          <div
            role="status"
            data-testid="cash-difference-banner"
            className={`flex items-start gap-3 rounded-xl border-2 px-4 py-3.5 ${
              diffResult.status === 'match'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                : 'border-amber-400 bg-amber-50 text-amber-950'
            }`}
          >
            {diffResult.status === 'match' ? (
              <CheckCircle2
                className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700"
                aria-hidden="true"
              />
            ) : (
              <AlertTriangle
                className="mt-0.5 h-5 w-5 shrink-0 text-amber-800"
                aria-hidden="true"
              />
            )}
            <div className="space-y-0.5">
              <p className="text-base font-bold">
                {diffResult.status === 'match'
                  ? UI_COPY.cash.matchLabel
                  : diffResult.status === 'shortage'
                    ? `${UI_COPY.cash.shortagePrefix} ${sessionSymbol} ${diffResult.absoluteDifference.toFixed()}`
                    : `${UI_COPY.cash.surplusPrefix} ${sessionSymbol} ${diffResult.absoluteDifference.toFixed()}`}
              </p>
              <p className="text-xs font-medium opacity-90">
                {UI_COPY.cash.expectedTitle}: {sessionSymbol} {expectedAmount} ·{' '}
                {UI_COPY.cash.countedTotalLabel}: {sessionSymbol} {countedTotal.toFixed()}
              </p>
            </div>
          </div>

          {diffResult.status !== 'match' ? (
            <fieldset className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
              <legend className="px-1 text-base font-bold text-foreground">
                {UI_COPY.cash.differenceQuestion}
              </legend>

              <div className="space-y-2.5">
                <label
                  htmlFor="diff-leave"
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5"
                >
                  <input
                    id="diff-leave"
                    data-testid="difference-leave-radio"
                    type="radio"
                    name="differenceResolution"
                    checked={!registerAdjustment}
                    onChange={() => onRegisterAdjustmentChange(false)}
                    className="h-4 w-4 accent-primary"
                  />
                  <span className="text-sm font-semibold text-foreground">
                    {UI_COPY.cash.leaveDifferenceOption}
                  </span>
                </label>

                <div className="space-y-2">
                  <label
                    htmlFor="diff-register"
                    className={`flex min-h-11 items-center gap-3 rounded-lg border px-3.5 py-2.5 ${
                      canApproveAdjustment
                        ? 'cursor-pointer border-border bg-card'
                        : 'cursor-not-allowed border-border/60 bg-muted/60 opacity-85'
                    }`}
                  >
                    <input
                      id="diff-register"
                      data-testid="difference-register-radio"
                      type="radio"
                      name="differenceResolution"
                      checked={registerAdjustment}
                      disabled={!canApproveAdjustment}
                      onChange={() => onRegisterAdjustmentChange(true)}
                      className="h-4 w-4 accent-primary"
                    />
                    <span className="text-sm font-semibold text-foreground">
                      {diffResult.status === 'shortage'
                        ? UI_COPY.cash.registerShortageOption
                        : UI_COPY.cash.registerSurplusOption}
                    </span>
                  </label>

                  {!canApproveAdjustment ? (
                    <p
                      data-testid="cashier-adjustment-restriction"
                      className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950"
                    >
                      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{UI_COPY.cash.cashierCannotApproveHint}</span>
                    </p>
                  ) : null}
                </div>
              </div>

              {registerAdjustment && canApproveAdjustment ? (
                <div className="space-y-1.5 pt-1">
                  <Label htmlFor="cash-adjustment-reason">
                    {UI_COPY.cash.adjustmentReasonLabel}
                  </Label>
                  <Textarea
                    id="cash-adjustment-reason"
                    data-testid="adjustment-reason-input"
                    value={adjustmentReason}
                    onChange={(event) => onAdjustmentReasonChange(event.target.value)}
                    placeholder={UI_COPY.cash.adjustmentReasonPlaceholder}
                    rows={2}
                    required
                  />
                </div>
              ) : null}
            </fieldset>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="cash-closing-note">{UI_COPY.cash.closingNoteLabel}</Label>
            <Input
              id="cash-closing-note"
              value={closingNote}
              onChange={(event) => onClosingNoteChange(event.target.value)}
              placeholder={UI_COPY.cash.closingNotePlaceholder}
              className="min-h-11"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              data-testid="close-cash-submit-button"
              disabled={isPending}
              className="min-h-11 w-full text-base sm:w-auto"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span>
                {isPending
                  ? UI_COPY.cash.closingButton
                  : diffResult.status === 'match'
                    ? UI_COPY.cash.closeButton
                    : UI_COPY.cash.closeWithDifferenceButton}
              </span>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
