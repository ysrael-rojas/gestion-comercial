'use client';

import { ACCOUNT_KIND_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { isValidCci, normalizeCci } from '@gestion-comercial/domain';
import { Alert, Badge, Button, Card, Input, Label, Select } from '@gestion-comercial/ui-web';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Edit3, Plus, Power, Save } from 'lucide-react';
import { useState } from 'react';
import {
  type AccountWithBalance,
  createAccountItem,
  fetchAccounts,
  updateAccountItem,
} from '../../lib/api';

type AccountKindKey = AccountWithBalance['kind'];
type CurrencyKey = AccountWithBalance['currency'];

const ACCOUNT_KIND_ORDER: AccountKindKey[] = ['cash_box', 'bank', 'wallet', 'card'];

function formatCurrencyAmount(currency: CurrencyKey, amount: string): string {
  const symbol = currency === 'USD' ? 'US$' : 'S/';
  return `${symbol} ${amount}`;
}

interface CashBoxSetupStepProps {
  readOnly?: boolean;
}

export function CashBoxSetupStep({ readOnly = false }: CashBoxSetupStepProps) {
  const queryClient = useQueryClient();

  const [kind, setKind] = useState<AccountKindKey>('cash_box');
  const [name, setName] = useState('');
  const [bankName, setBankName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [cci, setCci] = useState('');
  const [currency, setCurrency] = useState<CurrencyKey>('PEN');
  const [openingBalance, setOpeningBalance] = useState('0.00');
  const [formMessage, setFormMessage] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const [editingAccount, setEditingAccount] = useState<AccountWithBalance | null>(null);
  const [editName, setEditName] = useState('');
  const [editBankName, setEditBankName] = useState('');
  const [editAccountNumber, setEditAccountNumber] = useState('');
  const [editCci, setEditCci] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: fetchAccounts,
  });

  const createMutation = useMutation({
    mutationFn: createAccountItem,
    onSuccess: async () => {
      setFormMessage({ tone: 'success', text: UI_COPY.accounts.createSuccess });
      setName('');
      setBankName('');
      setAccountNumber('');
      setCci('');
      setOpeningBalance('0.00');
      await queryClient.invalidateQueries({ queryKey: ['accounts'] });
      await queryClient.invalidateQueries({ queryKey: ['config'] });
    },
    onError: (err) => {
      setFormMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'No pudimos guardar la cuenta.',
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: (params: { id: string; body: Parameters<typeof updateAccountItem>[1] }) =>
      updateAccountItem(params.id, params.body),
    onSuccess: async () => {
      setActionError(null);
      setEditingAccount(null);
      setFormMessage({ tone: 'success', text: UI_COPY.accounts.updateSuccess });
      await queryClient.invalidateQueries({ queryKey: ['accounts'] });
      await queryClient.invalidateQueries({ queryKey: ['config'] });
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'No pudimos actualizar la cuenta.');
    },
  });

  const normalizedCci = normalizeCci(cci);
  const hasCciInput = normalizedCci.length > 0;
  const cciValid = !hasCciInput || isValidCci(normalizedCci);

  const normalizedEditCci = normalizeCci(editCci);
  const editCciValid = normalizedEditCci.length === 0 || isValidCci(normalizedEditCci);

  function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFormMessage(null);

    if (hasCciInput && !cciValid) {
      setFormMessage({ tone: 'error', text: UI_COPY.accounts.cciInvalidHint });
      return;
    }

    createMutation.mutate({
      kind,
      name: name.trim(),
      bankName: bankName.trim() || null,
      accountNumber: accountNumber.trim() || null,
      cci: hasCciInput ? normalizedCci : null,
      currency,
      openingBalance: openingBalance.trim() || '0.00',
    });
  }

  function handleEditSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!editingAccount) return;
    setActionError(null);

    if (!editCciValid) {
      setActionError(UI_COPY.accounts.cciInvalidHint);
      return;
    }

    updateMutation.mutate({
      id: editingAccount.id,
      body: {
        name: editName.trim(),
        bankName: editBankName.trim() || null,
        accountNumber: editAccountNumber.trim() || null,
        cci: normalizedEditCci.length > 0 ? normalizedEditCci : null,
      },
    });
  }

  const items = accountsQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      {!readOnly ? (
        <Card className="space-y-5">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900">{UI_COPY.accounts.newAccountTitle}</h2>
            <p className="text-sm text-slate-700">{UI_COPY.accounts.newAccountHint}</p>
          </div>

          {formMessage ? <Alert tone={formMessage.tone}>{formMessage.text}</Alert> : null}

          <form onSubmit={handleCreateSubmit} className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="account-kind">{UI_COPY.accounts.kindLabel}</Label>
              <Select
                id="account-kind"
                value={kind}
                onChange={(e) => setKind(e.target.value as AccountKindKey)}
              >
                {ACCOUNT_KIND_ORDER.map((k) => (
                  <option key={k} value={k}>
                    {ACCOUNT_KIND_LABELS[k]}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="account-name">{UI_COPY.accounts.nameLabel}</Label>
              <Input
                id="account-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={UI_COPY.accounts.namePlaceholder}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="account-currency">{UI_COPY.accounts.currencyLabel}</Label>
              <Select
                id="account-currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyKey)}
              >
                <option value="PEN">Soles (PEN)</option>
                <option value="USD">Dólares (USD)</option>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="account-opening-balance">
                {UI_COPY.accounts.openingBalanceLabel}
              </Label>
              <Input
                id="account-opening-balance"
                inputMode="decimal"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="account-bank-name">{UI_COPY.accounts.bankNameLabel}</Label>
              <Input
                id="account-bank-name"
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder={UI_COPY.accounts.bankNamePlaceholder}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="account-number">{UI_COPY.accounts.accountNumberLabel}</Label>
              <Input
                id="account-number"
                value={accountNumber}
                onChange={(e) => setAccountNumber(e.target.value)}
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="account-cci">{UI_COPY.accounts.cciLabel}</Label>
              <Input
                id="account-cci"
                inputMode="numeric"
                maxLength={24}
                value={cci}
                onChange={(e) => setCci(e.target.value)}
                placeholder={UI_COPY.accounts.cciPlaceholder}
              />
              {hasCciInput ? (
                <p
                  className={`flex items-center gap-1 text-xs font-medium ${
                    cciValid ? 'text-emerald-800' : 'text-red-700'
                  }`}
                >
                  {cciValid ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                  <span>
                    {cciValid ? UI_COPY.accounts.cciValidHint : UI_COPY.accounts.cciInvalidHint}
                  </span>
                </p>
              ) : null}
            </div>

            <div className="sm:col-span-2">
              <Button
                type="submit"
                disabled={createMutation.isPending}
                className="w-full sm:w-auto"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>
                  {createMutation.isPending
                    ? UI_COPY.accounts.creatingButton
                    : UI_COPY.accounts.createButton}
                </span>
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {actionError ? <Alert tone="error">{actionError}</Alert> : null}

      {editingAccount ? (
        <Card className="space-y-4 border-blue-300 bg-blue-50/40">
          <h3 className="text-base font-bold text-slate-900">
            Editar cuenta: {editingAccount.name}
          </h3>
          <form onSubmit={handleEditSubmit} className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="edit-account-name">{UI_COPY.accounts.nameLabel}</Label>
              <Input
                id="edit-account-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-account-bank">{UI_COPY.accounts.bankNameLabel}</Label>
              <Input
                id="edit-account-bank"
                value={editBankName}
                onChange={(e) => setEditBankName(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-account-number">{UI_COPY.accounts.accountNumberLabel}</Label>
              <Input
                id="edit-account-number"
                value={editAccountNumber}
                onChange={(e) => setEditAccountNumber(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="edit-account-cci">{UI_COPY.accounts.cciLabel}</Label>
              <Input
                id="edit-account-cci"
                value={editCci}
                maxLength={24}
                onChange={(e) => setEditCci(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button type="submit" disabled={updateMutation.isPending}>
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.accounts.saveEditButton}</span>
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  setEditingAccount(null);
                  setActionError(null);
                }}
              >
                <span>{UI_COPY.accounts.cancelEditButton}</span>
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {accountsQuery.isLoading ? (
        <Card>
          <p className="text-sm text-slate-700">Cargando tus cajas y cuentas...</p>
        </Card>
      ) : accountsQuery.error ? (
        <Alert tone="error">No pudimos cargar las cuentas de tu empresa.</Alert>
      ) : items.length === 0 ? (
        <Card className="space-y-2 border-dashed text-center">
          <h3 className="text-base font-bold text-slate-900">{UI_COPY.accounts.emptyTitle}</h3>
          <p className="text-sm text-slate-700">{UI_COPY.accounts.emptyDescription}</p>
        </Card>
      ) : (
        <Card className="space-y-4">
          <ul className="divide-y divide-slate-200">
            {items.map((account) => (
              <li
                key={account.id}
                data-testid={`account-row-${account.name}`}
                className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-slate-950">{account.name}</span>
                    <Badge variant="info">{ACCOUNT_KIND_LABELS[account.kind]}</Badge>
                    <Badge variant={account.isActive ? 'success' : 'neutral'}>
                      {account.isActive
                        ? UI_COPY.accounts.activeBadge
                        : UI_COPY.accounts.inactiveBadge}
                    </Badge>
                    {account.bankName ? (
                      <span className="text-xs font-medium text-slate-700">{account.bankName}</span>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-700">
                    <span>
                      {UI_COPY.accounts.openingLabel}:{' '}
                      <strong className="font-mono tabular-nums text-slate-900">
                        {formatCurrencyAmount(account.currency, account.openingBalance)}
                      </strong>
                    </span>
                    {account.cci ? (
                      <span>
                        CCI: <strong className="font-mono text-slate-900">{account.cci}</strong>
                      </span>
                    ) : null}
                    {account.accountNumber ? (
                      <span>
                        N.º:{' '}
                        <strong className="font-mono text-slate-900">
                          {account.accountNumber}
                        </strong>
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 lg:justify-end">
                  <div className="text-left lg:text-right">
                    <p className="text-xs font-medium text-slate-600">
                      {UI_COPY.accounts.currentBalanceLabel}
                    </p>
                    <p className="font-mono text-lg font-bold tabular-nums text-slate-950">
                      {formatCurrencyAmount(account.currency, account.balance)}
                    </p>
                  </div>

                  {!readOnly ? (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="outline"
                        onClick={() => {
                          setActionError(null);
                          setEditingAccount(account);
                          setEditName(account.name);
                          setEditBankName(account.bankName ?? '');
                          setEditAccountNumber(account.accountNumber ?? '');
                          setEditCci(account.cci ?? '');
                        }}
                        className="text-sm"
                      >
                        <Edit3 className="h-4 w-4" aria-hidden="true" />
                        <span>{UI_COPY.accounts.editButton}</span>
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() =>
                          updateMutation.mutate({
                            id: account.id,
                            body: { isActive: !account.isActive },
                          })
                        }
                        disabled={updateMutation.isPending}
                        className="text-sm"
                      >
                        <Power className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {account.isActive
                            ? UI_COPY.accounts.deactivateButton
                            : UI_COPY.accounts.activateButton}
                        </span>
                      </Button>
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
