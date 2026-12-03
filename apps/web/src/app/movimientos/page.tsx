'use client';

import {
  ACCOUNT_KIND_LABELS,
  LEDGER_DIRECTION_LABELS,
  LEDGER_PAYMENT_CONTEXT_LABELS,
  LEDGER_SOURCE_LABELS,
  UI_COPY,
} from '@gestion-comercial/copy';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Select,
  Separator,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gestion-comercial/ui-web';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  CreditCard,
  Landmark,
  Plus,
  ShieldAlert,
  Smartphone,
  Wallet,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AppShell, canAccessMovements } from '../../components/app-shell';
import {
  type AccountWithBalance,
  createLedgerEntryItem,
  fetchAccounts,
  fetchLedgerEntries,
  type LedgerEntry,
  type MeResponse,
} from '../../lib/api';

const ACCOUNT_KIND_ICONS: Record<AccountWithBalance['kind'], typeof Wallet> = {
  cash_box: Wallet,
  bank: Landmark,
  wallet: Smartphone,
  card: CreditCard,
};

function resolveEntrySourceLabel(entry: LedgerEntry): string {
  if (entry.sourceType !== 'payment') {
    return LEDGER_SOURCE_LABELS[entry.sourceType];
  }
  if (
    entry.note?.startsWith('Reversión de pago') ||
    entry.note?.startsWith('Reversión por anulación de compra')
  ) {
    return LEDGER_PAYMENT_CONTEXT_LABELS.paymentReversal;
  }
  if (entry.note?.startsWith('Reversión de cobro')) {
    return LEDGER_PAYMENT_CONTEXT_LABELS.collectionReversal;
  }
  return entry.direction === 'out'
    ? LEDGER_PAYMENT_CONTEXT_LABELS.purchasePayment
    : LEDGER_PAYMENT_CONTEXT_LABELS.saleCollection;
}

function formatLimaTimeHHMM(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return '--:--';
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function formatLimaDateTime(isoTimestamp: string): { date: string; time: string } {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) {
    return { date: '', time: '' };
  }
  const date = new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    dateStyle: 'short',
  }).format(d);
  const time = new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  return { date, time };
}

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

function MovementsContent({ me }: { me: MeResponse }) {
  const queryClient = useQueryClient();
  const canCreate = me.role === 'admin' || me.role === 'cashier';
  const readOnly = me.role === 'accountant';

  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [direction, setDirection] = useState<'in' | 'out'>('out');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey());
  const [formMessage, setFormMessage] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const [filterAccountId, setFilterAccountId] = useState('');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [extraEntries, setExtraEntries] = useState<LedgerEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const accountsQuery = useQuery({
    queryKey: ['accounts'],
    queryFn: fetchAccounts,
  });

  const ledgerQuery = useQuery({
    queryKey: ['ledger', 'entries', filterAccountId, filterFrom, filterTo],
    queryFn: () =>
      fetchLedgerEntries({
        accountId: filterAccountId || undefined,
        from: filterFrom || undefined,
        to: filterTo || undefined,
        limit: 25,
      }),
  });

  useEffect(() => {
    setExtraEntries([]);
    setNextCursor(ledgerQuery.data?.nextCursor ?? null);
  }, [ledgerQuery.data]);

  const activeAccounts = (accountsQuery.data?.items ?? []).filter((a) => a.isActive);

  useEffect(() => {
    const firstActive = activeAccounts[0];
    if (!selectedAccountId && firstActive) {
      setSelectedAccountId(firstActive.id);
    }
  }, [activeAccounts, selectedAccountId]);

  const createMutation = useMutation({
    mutationFn: (payload: { key: string; body: Parameters<typeof createLedgerEntryItem>[1] }) =>
      createLedgerEntryItem(payload.key, payload.body),
    onSuccess: async () => {
      setFormMessage({ tone: 'success', text: UI_COPY.movements.createSuccess });
      setAmount('');
      setNote('');
      setIdempotencyKey(createIdempotencyKey());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['ledger'] }),
      ]);
    },
    onError: (err) => {
      setFormMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'No pudimos registrar el movimiento.',
      });
    },
  });

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFormMessage(null);
    if (!selectedAccountId) {
      setFormMessage({ tone: 'error', text: UI_COPY.movements.noActiveAccountsHint });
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

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchLedgerEntries({
        accountId: filterAccountId || undefined,
        from: filterFrom || undefined,
        to: filterTo || undefined,
        limit: 25,
        cursor: nextCursor,
      });
      setExtraEntries((prev) => [...prev, ...page.items]);
      setNextCursor(page.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }

  const accountsList = accountsQuery.data?.items ?? [];
  const entriesList = [...(ledgerQuery.data?.items ?? []), ...extraEntries];
  const cutoffIso = ledgerQuery.data?.asOf ?? accountsQuery.data?.asOf;
  const cutoffHHMM = cutoffIso ? formatLimaTimeHHMM(cutoffIso) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {UI_COPY.movements.title}
          </h1>
          <p className="text-sm text-muted-foreground">{UI_COPY.movements.subtitle}</p>
        </div>
        {cutoffHHMM ? (
          <p
            data-testid="movements-as-of"
            className="inline-flex w-fit items-center rounded-full border border-border bg-secondary px-3 py-1 text-xs font-semibold tracking-tight text-secondary-foreground"
          >
            {UI_COPY.movements.updatedAtPrefix} {cutoffHHMM}
          </p>
        ) : null}
      </div>

      {readOnly ? <Alert tone="info">{UI_COPY.movements.readOnlyBanner}</Alert> : null}
      {me.role === 'cashier' ? <Alert tone="info">{UI_COPY.movements.cashierHint}</Alert> : null}

      <section aria-labelledby="balances-heading" className="space-y-3">
        <h2 id="balances-heading" className="text-lg font-bold text-foreground">
          {UI_COPY.movements.balancesTitle}
        </h2>

        {accountsQuery.isLoading ? (
          <Card>
            <p className="text-sm text-muted-foreground">Calculando saldos actuales...</p>
          </Card>
        ) : accountsList.length === 0 ? (
          <Card className="space-y-3 border-dashed text-center">
            <p className="text-sm text-muted-foreground">
              {UI_COPY.movements.noActiveAccountsHint}
            </p>
            {me.role === 'admin' ? (
              <div>
                <Link
                  href="/configuracion/cuentas"
                  className="inline-flex min-h-11 items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-xs hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  Ir a {UI_COPY.nav.accounts}
                </Link>
              </div>
            ) : null}
          </Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {accountsList.map((account) => {
              const KindIcon = ACCOUNT_KIND_ICONS[account.kind];
              return (
                <Card
                  key={account.id}
                  data-testid={`balance-card-${account.name}`}
                  className="flex items-center justify-between gap-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <KindIcon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-base font-bold text-foreground">
                          {account.name}
                        </span>
                        <Badge variant="info">{ACCOUNT_KIND_LABELS[account.kind]}</Badge>
                      </div>
                      {!account.isActive ? (
                        <Badge variant="neutral">{UI_COPY.accounts.inactiveBadge}</Badge>
                      ) : null}
                    </div>
                  </div>

                  <p className="shrink-0 text-right font-mono text-lg font-bold tabular-nums text-foreground">
                    {formatMoneyDisplay(account.currency, account.balance)}
                  </p>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      {canCreate ? (
        <Card className="space-y-4">
          <CardHeader>
            <CardTitle className="text-lg">
              <h2>{UI_COPY.movements.newMovementTitle}</h2>
            </CardTitle>
          </CardHeader>

          <CardContent className="space-y-4">
            {formMessage ? <Alert tone={formMessage.tone}>{formMessage.text}</Alert> : null}

            {activeAccounts.length === 0 ? (
              <Alert tone="info">{UI_COPY.movements.noActiveAccountsHint}</Alert>
            ) : (
              <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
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

                <div className="space-y-1.5">
                  <Label htmlFor="movement-note">{UI_COPY.movements.noteLabel}</Label>
                  <Input
                    id="movement-note"
                    placeholder={UI_COPY.movements.notePlaceholder}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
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
                        ? UI_COPY.movements.submittingButton
                        : UI_COPY.movements.submitButton}
                    </span>
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      ) : null}

      <Card className="space-y-4">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <CardTitle className="text-lg">
            <h2>{UI_COPY.movements.listTitle}</h2>
          </CardTitle>

          <div className="grid gap-2 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="filter-account" className="text-xs">
                Filtrar por cuenta
              </Label>
              <Select
                id="filter-account"
                value={filterAccountId}
                onChange={(e) => setFilterAccountId(e.target.value)}
              >
                <option value="">{UI_COPY.movements.allAccountsOption}</option>
                {accountsList.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="filter-from" className="text-xs">
                {UI_COPY.movements.fromDateLabel}
              </Label>
              <Input
                id="filter-from"
                type="date"
                value={filterFrom}
                onChange={(e) => setFilterFrom(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="filter-to" className="text-xs">
                {UI_COPY.movements.toDateLabel}
              </Label>
              <Input
                id="filter-to"
                type="date"
                value={filterTo}
                onChange={(e) => setFilterTo(e.target.value)}
              />
            </div>
          </div>
        </CardHeader>

        <Separator />

        <CardContent className="space-y-4">
          {ledgerQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Cargando movimientos...</p>
          ) : ledgerQuery.error ? (
            <Alert tone="error">No pudimos cargar los movimientos.</Alert>
          ) : entriesList.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-muted/40 px-4 py-8 text-center">
              <h3 className="text-base font-bold text-foreground">
                {UI_COPY.movements.emptyTitle}
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                {UI_COPY.movements.emptyDescription}
              </p>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Movimiento</TableHead>
                  <TableHead className="text-right">Importe</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entriesList.map((entry) => {
                  const { date, time } = formatLimaDateTime(entry.occurredAt);
                  const isIn = entry.direction === 'in';
                  const signedPrefix = isIn ? '+' : '-';

                  return (
                    <TableRow key={entry.id} data-testid={`ledger-entry-${entry.id}`}>
                      <TableCell className="align-top text-xs text-muted-foreground">
                        <div className="font-medium text-foreground">{date}</div>
                        <div>{time}</div>
                      </TableCell>
                      <TableCell className="whitespace-normal">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={isIn ? 'success' : 'warning'}>
                            {isIn ? (
                              <ArrowDownLeft className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ArrowUpRight className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            {LEDGER_DIRECTION_LABELS[entry.direction]}
                          </Badge>
                          <span className="text-sm font-bold text-foreground">
                            {entry.accountName}
                          </span>
                          {entry.sourceType !== 'manual' ? (
                            <Badge variant={entry.sourceType === 'adjustment' ? 'warning' : 'info'}>
                              {resolveEntrySourceLabel(entry)}
                            </Badge>
                          ) : null}
                        </div>
                        {entry.note ? (
                          <p className="mt-1 text-sm text-foreground">{entry.note}</p>
                        ) : null}
                        <p className="mt-1 text-xs text-muted-foreground">
                          {UI_COPY.movements.registeredByPrefix}{' '}
                          <span className="font-semibold text-foreground">
                            {entry.createdByName}
                          </span>
                        </p>
                      </TableCell>
                      <TableCell
                        className={`text-right align-top font-mono text-base font-bold tabular-nums ${
                          isIn ? 'text-emerald-800' : 'text-foreground'
                        }`}
                      >
                        {signedPrefix} {formatMoneyDisplay(entry.currency, entry.amount)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}

          {nextCursor ? (
            <div>
              <Button variant="outline" onClick={handleLoadMore} disabled={loadingMore}>
                {UI_COPY.movements.loadMoreButton}
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

export default function MovementsPage() {
  return (
    <AppShell>
      {(me) => {
        if (!canAccessMovements(me.role)) {
          return (
            <Card className="mx-auto max-w-xl space-y-4">
              <div className="flex items-start gap-3">
                <ShieldAlert
                  className="mt-0.5 h-6 w-6 shrink-0 text-destructive"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <h1 className="text-xl font-bold text-foreground">
                    {UI_COPY.movements.accessDeniedTitle}
                  </h1>
                  <p className="text-sm text-muted-foreground">
                    {UI_COPY.movements.accessDeniedDescription}
                  </p>
                </div>
              </div>
              <Alert tone="error">{UI_COPY.movements.accessDeniedDescription}</Alert>
              <div>
                <Link
                  href="/"
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-input bg-card px-4 py-2.5 text-base font-semibold text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  <span>{UI_COPY.config.backHomeButton}</span>
                </Link>
              </div>
            </Card>
          );
        }

        return <MovementsContent me={me} />;
      }}
    </AppShell>
  );
}
