'use client';

import { LEDGER_DIRECTION_LABELS, UI_COPY } from '@gestion-comercial/copy';
import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
} from '@gestion-comercial/ui-web';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type AccountWithBalance, createLedgerEntryItem } from '../../lib/api';

function formatMoneyDisplay(currency: 'PEN' | 'USD', amount: string): string {
  const symbol = currency === 'USD' ? 'US$' : 'S/';
  return `${symbol} ${amount}`;
}

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `mov-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

interface NewMovementDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeAccounts: AccountWithBalance[];
  onCreated: (message: string) => void;
}

export function NewMovementDialog({
  open,
  onOpenChange,
  activeAccounts,
  onCreated,
}: NewMovementDialogProps) {
  const queryClient = useQueryClient();

  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [direction, setDirection] = useState<'in' | 'out'>('out');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey());
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const firstActive = activeAccounts[0];
    if (!firstActive) {
      if (selectedAccountId) {
        setSelectedAccountId('');
      }
      return;
    }

    const stillExists = activeAccounts.some((a) => a.id === selectedAccountId);
    if (!selectedAccountId || !stillExists) {
      setSelectedAccountId(firstActive.id);
    }
  }, [activeAccounts, selectedAccountId]);

  const createMutation = useMutation({
    mutationFn: (payload: { key: string; body: Parameters<typeof createLedgerEntryItem>[1] }) =>
      createLedgerEntryItem(payload.key, payload.body),
    onSuccess: async () => {
      setAmount('');
      setNote('');
      setFormError(null);
      setIdempotencyKey(createIdempotencyKey());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['ledger'] }),
      ]);
      onCreated(UI_COPY.movements.createSuccess);
      onOpenChange(false);
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'No pudimos registrar el movimiento.');
    },
  });

  function handleOpenChange(nextOpen: boolean) {
    if (createMutation.isPending) {
      return;
    }
    setFormError(null);
    onOpenChange(nextOpen);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (!selectedAccountId) {
      setFormError(UI_COPY.movements.noActiveAccountsHint);
      return;
    }

    createMutation.mutate({
      key: idempotencyKey,
      body: {
        accountId: selectedAccountId,
        direction,
        amount: amount.trim(),
        note: note.trim() || null,
      },
    });
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{UI_COPY.movements.newMovementTitle}</DialogTitle>
          <DialogDescription>{UI_COPY.movements.newMovementDescription}</DialogDescription>
        </DialogHeader>

        {activeAccounts.length === 0 ? (
          <div className="space-y-4">
            <Alert tone="info">{UI_COPY.movements.noActiveAccountsHint}</Alert>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
                {UI_COPY.movements.cancelButton}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {formError ? <Alert tone="error">{formError}</Alert> : null}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="movement-account">{UI_COPY.movements.accountLabel}</Label>
                <Select
                  id="movement-account"
                  value={selectedAccountId}
                  onChange={(e) => {
                    setSelectedAccountId(e.target.value);
                    setIdempotencyKey(createIdempotencyKey());
                  }}
                >
                  {activeAccounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name} ({formatMoneyDisplay(account.currency, account.balance)})
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="movement-direction">{UI_COPY.movements.directionLabel}</Label>
                <Select
                  id="movement-direction"
                  value={direction}
                  onChange={(e) => {
                    setDirection(e.target.value as 'in' | 'out');
                    setIdempotencyKey(createIdempotencyKey());
                  }}
                >
                  <option value="out">{LEDGER_DIRECTION_LABELS.out}</option>
                  <option value="in">{LEDGER_DIRECTION_LABELS.in}</option>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="movement-amount">{UI_COPY.movements.amountLabel}</Label>
                <Input
                  id="movement-amount"
                  inputMode="decimal"
                  placeholder="50.00"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    setIdempotencyKey(createIdempotencyKey());
                  }}
                  required
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="movement-note">{UI_COPY.movements.noteLabel}</Label>
                <Input
                  id="movement-note"
                  placeholder={UI_COPY.movements.notePlaceholder}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={createMutation.isPending}
                onClick={() => handleOpenChange(false)}
              >
                {UI_COPY.movements.cancelButton}
              </Button>
              <Button
                type="submit"
                data-testid="submit-movement-button"
                disabled={createMutation.isPending}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>
                  {createMutation.isPending
                    ? UI_COPY.movements.submittingButton
                    : UI_COPY.movements.submitButton}
                </span>
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
