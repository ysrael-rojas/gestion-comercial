'use client';

import { ACCOUNT_KIND_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { isValidCci, normalizeCci } from '@gestion-comercial/domain';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  Separator,
} from '@gestion-comercial/ui-web';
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
  wizardMode?: boolean;
  onChanged?: () => void;
}

export function CashBoxSetupStep({
  readOnly = false,
  wizardMode = false,
  onChanged,
}: CashBoxSetupStepProps) {
  const queryClient = useQueryClient();

  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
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
      setDialogError(null);
      setCreateDialogOpen(false);
      setFormMessage({ tone: 'success', text: UI_COPY.accounts.createSuccess });
      setName('');
      setBankName('');
      setAccountNumber('');
      setCci('');
      setOpeningBalance('0.00');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['config'] }),
        queryClient.invalidateQueries({ queryKey: ['setup', 'status'] }),
      ]);
      onChanged?.();
    },
    onError: (err) => {
      const message = err instanceof Error ? err.message : 'No pudimos guardar la cuenta.';
      if (wizardMode) {
        setFormMessage({ tone: 'error', text: message });
      } else {
        setDialogError(message);
      }
    },
  });

  const updateMutation = useMutation({
    mutationFn: (params: { id: string; body: Parameters<typeof updateAccountItem>[1] }) =>
      updateAccountItem(params.id, params.body),
    onSuccess: async () => {
      setActionError(null);
      setEditingAccount(null);
      setFormMessage({ tone: 'success', text: UI_COPY.accounts.updateSuccess });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['config'] }),
        queryClient.invalidateQueries({ queryKey: ['setup', 'status'] }),
      ]);
      onChanged?.();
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
    setDialogError(null);

    if (hasCciInput && !cciValid) {
      if (wizardMode) {
        setFormMessage({ tone: 'error', text: UI_COPY.accounts.cciInvalidHint });
      } else {
        setDialogError(UI_COPY.accounts.cciInvalidHint);
      }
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

  const createFormFields = (
    <>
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
        <Label htmlFor="account-opening-balance">{UI_COPY.accounts.openingBalanceLabel}</Label>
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
          aria-invalid={hasCciInput && !cciValid}
          value={cci}
          onChange={(e) => setCci(e.target.value)}
          placeholder={UI_COPY.accounts.cciPlaceholder}
        />
        {hasCciInput ? (
          <p
            className={`flex items-center gap-1 text-xs font-medium ${
              cciValid ? 'text-emerald-800' : 'text-destructive'
            }`}
          >
            {cciValid ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> : null}
            <span>
              {cciValid ? UI_COPY.accounts.cciValidHint : UI_COPY.accounts.cciInvalidHint}
            </span>
          </p>
        ) : null}
      </div>
    </>
  );

  function openCreateDialog() {
    setDialogError(null);
    setFormMessage(null);
    setCreateDialogOpen(true);
  }

  return (
    <div className="space-y-6">
      {!readOnly && wizardMode ? (
        <Card className="space-y-5">
          <CardHeader>
            <CardTitle className="text-lg">{UI_COPY.accounts.newAccountTitle}</CardTitle>
            <CardDescription>{UI_COPY.accounts.newAccountHint}</CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {formMessage ? <Alert tone={formMessage.tone}>{formMessage.text}</Alert> : null}

            <form onSubmit={handleCreateSubmit} className="grid gap-4 sm:grid-cols-2">
              {createFormFields}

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
          </CardContent>
        </Card>
      ) : null}

      {!wizardMode && formMessage ? (
        <Alert tone={formMessage.tone}>{formMessage.text}</Alert>
      ) : null}

      {!readOnly && !wizardMode ? (
        <Dialog
          open={createDialogOpen}
          onOpenChange={(open) => {
            if (createMutation.isPending) return;
            setCreateDialogOpen(open);
            setDialogError(null);
          }}
        >
          <DialogContent className="bg-card sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{UI_COPY.accounts.newAccountTitle}</DialogTitle>
              <DialogDescription>{UI_COPY.accounts.newAccountHint}</DialogDescription>
            </DialogHeader>

            <form onSubmit={handleCreateSubmit} className="grid gap-4 sm:grid-cols-2">
              {dialogError ? (
                <div className="sm:col-span-2">
                  <Alert tone="error">{dialogError}</Alert>
                </div>
              ) : null}

              {createFormFields}

              <DialogFooter className="sm:col-span-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={createMutation.isPending}
                  onClick={() => {
                    setCreateDialogOpen(false);
                    setDialogError(null);
                  }}
                >
                  <span>{UI_COPY.accounts.cancelEditButton}</span>
                </Button>
                <Button type="submit" disabled={createMutation.isPending}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {createMutation.isPending
                      ? UI_COPY.accounts.creatingButton
                      : UI_COPY.accounts.createButton}
                  </span>
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      {actionError && !editingAccount ? <Alert tone="error">{actionError}</Alert> : null}

      <Dialog
        open={Boolean(editingAccount)}
        onOpenChange={(open) => {
          if (!open) {
            setEditingAccount(null);
            setActionError(null);
          }
        }}
      >
        <DialogContent className="bg-card sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Editar cuenta: {editingAccount?.name}</DialogTitle>
            <DialogDescription>
              Actualiza el nombre, banco o CCI de esta cuenta. El saldo se conserva intacto.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleEditSubmit} className="grid gap-4 sm:grid-cols-2">
            {actionError ? (
              <div className="sm:col-span-2">
                <Alert tone="error">{actionError}</Alert>
              </div>
            ) : null}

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
                aria-invalid={!editCciValid}
                onChange={(e) => setEditCci(e.target.value)}
              />
            </div>

            <DialogFooter className="sm:col-span-2">
              <Button
                variant="outline"
                onClick={() => {
                  setEditingAccount(null);
                  setActionError(null);
                }}
              >
                <span>{UI_COPY.accounts.cancelEditButton}</span>
              </Button>
              <Button type="submit" disabled={updateMutation.isPending}>
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.accounts.saveEditButton}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {accountsQuery.isLoading ? (
        <Card>
          <p className="text-sm text-muted-foreground">Cargando tus cajas y cuentas...</p>
        </Card>
      ) : accountsQuery.error ? (
        <Alert tone="error">No pudimos cargar las cuentas de tu empresa.</Alert>
      ) : items.length === 0 ? (
        <Card className="space-y-3 border-dashed text-center">
          <h3 className="text-base font-bold text-foreground">{UI_COPY.accounts.emptyTitle}</h3>
          <p className="text-sm text-muted-foreground">{UI_COPY.accounts.emptyDescription}</p>
          {!readOnly && !wizardMode ? (
            <div>
              <Button
                type="button"
                data-testid="open-new-account-button"
                onClick={openCreateDialog}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.accounts.createButton}</span>
              </Button>
            </div>
          ) : null}
        </Card>
      ) : (
        <Card className="space-y-4">
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <CardTitle className="text-lg">Cajas y cuentas registradas</CardTitle>
              <CardDescription>
                El saldo actual deriva siempre del saldo inicial y tus movimientos acumulados.
              </CardDescription>
            </div>
            {!readOnly && !wizardMode ? (
              <Button
                type="button"
                data-testid="open-new-account-button"
                onClick={openCreateDialog}
                className="w-full sm:w-auto"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.accounts.createButton}</span>
              </Button>
            ) : null}
          </CardHeader>

          <Separator />

          <CardContent>
            <ul className="divide-y divide-border">
              {items.map((account) => (
                <li
                  key={account.id}
                  data-testid={`account-row-${account.name}`}
                  className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-bold text-foreground">{account.name}</span>
                      <Badge variant="info">{ACCOUNT_KIND_LABELS[account.kind]}</Badge>
                      <Badge variant={account.isActive ? 'success' : 'neutral'}>
                        {account.isActive
                          ? UI_COPY.accounts.activeBadge
                          : UI_COPY.accounts.inactiveBadge}
                      </Badge>
                      {account.bankName ? (
                        <span className="text-xs font-medium text-muted-foreground">
                          {account.bankName}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
                      <span>
                        {UI_COPY.accounts.openingLabel}:{' '}
                        <strong className="font-mono tabular-nums text-foreground">
                          {formatCurrencyAmount(account.currency, account.openingBalance)}
                        </strong>
                      </span>
                      {account.cci ? (
                        <span>
                          CCI: <strong className="font-mono text-foreground">{account.cci}</strong>
                        </span>
                      ) : null}
                      {account.accountNumber ? (
                        <span>
                          N.º:{' '}
                          <strong className="font-mono text-foreground">
                            {account.accountNumber}
                          </strong>
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 lg:justify-end">
                    <div className="text-left lg:text-right">
                      <p className="text-xs font-medium text-muted-foreground">
                        {UI_COPY.accounts.currentBalanceLabel}
                      </p>
                      <p className="font-mono text-lg font-bold tabular-nums text-foreground">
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
          </CardContent>
        </Card>
      )}
    </div>
  );
}
