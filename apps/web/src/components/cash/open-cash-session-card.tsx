'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Select,
  Separator,
} from '@gestion-comercial/ui-web';
import { Wallet } from 'lucide-react';

export interface CashBoxOption {
  id: string;
  name: string;
  currency: 'PEN' | 'USD';
}

export interface OpenCashSessionCardProps {
  cashBoxes: CashBoxOption[];
  selectedCashBoxId: string;
  onSelectCashBox: (id: string) => void;
  openingAmount: string;
  onOpeningAmountChange: (value: string) => void;
  isPending: boolean;
  onSubmit: (event: React.FormEvent) => void;
}

export function OpenCashSessionCard({
  cashBoxes,
  selectedCashBoxId,
  onSelectCashBox,
  openingAmount,
  onOpeningAmountChange,
  isPending,
  onSubmit,
}: OpenCashSessionCardProps) {
  return (
    <Card data-testid="open-cash-form-card">
      <CardHeader>
        <CardTitle className="text-xl">{UI_COPY.cash.openCardTitle}</CardTitle>
        <CardDescription>{UI_COPY.cash.openCardSubtitle}</CardDescription>
      </CardHeader>
      <Separator />
      <CardContent className="pt-5">
        <form onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="open-cash-box">{UI_COPY.cash.cashBoxLabel}</Label>
            <Select
              id="open-cash-box"
              value={selectedCashBoxId}
              onChange={(event) => onSelectCashBox(event.target.value)}
              disabled={isPending}
              className="min-h-11"
            >
              {cashBoxes.map((box) => (
                <option key={box.id} value={box.id}>
                  {box.name} ({box.currency})
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="open-cash-amount">{UI_COPY.cash.openingAmountLabel}</Label>
            <Input
              id="open-cash-amount"
              data-testid="opening-amount-input"
              type="text"
              inputMode="decimal"
              value={openingAmount}
              onChange={(event) => onOpeningAmountChange(event.target.value)}
              disabled={isPending}
              className="min-h-11 font-mono text-base font-semibold tabular-nums"
              required
            />
          </div>

          <div className="sm:col-span-2">
            <Button
              type="submit"
              data-testid="open-cash-submit-button"
              disabled={isPending}
              className="min-h-11 w-full text-base sm:w-auto"
            >
              <Wallet className="h-4 w-4" aria-hidden="true" />
              <span>{isPending ? UI_COPY.cash.openingButton : UI_COPY.cash.openButton}</span>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
