'use client';

import { LEGAL_THRESHOLD_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { businessDate } from '@gestion-comercial/domain';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  type ColumnDef,
  DataTable,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
} from '@gestion-comercial/ui-web';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ConfigLayout } from '../../../components/config/config-layout';
import { RecentChangesPanel } from '../../../components/config/recent-changes-panel';
import {
  createLegalThresholdItem,
  createTaxRateItem,
  fetchLegalThresholds,
  fetchTaxRates,
  type LegalThreshold,
  type TaxRate,
} from '../../../lib/api';

type ThresholdKind = LegalThreshold['kind'];
type CurrencyCode = LegalThreshold['currency'];

function TaxesAndThresholdsView({ readOnly }: { readOnly: boolean }) {
  const queryClient = useQueryClient();

  const taxRatesQuery = useQuery({
    queryKey: ['config', 'tax-rates'],
    queryFn: fetchTaxRates,
  });

  const thresholdsQuery = useQuery({
    queryKey: ['config', 'legal-thresholds'],
    queryFn: fetchLegalThresholds,
  });

  const [rateDialogOpen, setRateDialogOpen] = useState(false);
  const [rateDialogError, setRateDialogError] = useState<string | null>(null);
  const [newRate, setNewRate] = useState('0.1800');
  const [rateValidFrom, setRateValidFrom] = useState(() => businessDate());
  const [rateRef, setRateRef] = useState('');
  const [rateFeedback, setRateFeedback] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const [thresholdDialogOpen, setThresholdDialogOpen] = useState(false);
  const [thresholdDialogError, setThresholdDialogError] = useState<string | null>(null);
  const [thresholdKind, setThresholdKind] = useState<ThresholdKind>('banking_law');
  const [thresholdAmount, setThresholdAmount] = useState('2000.00');
  const [thresholdCurrency, setThresholdCurrency] = useState<CurrencyCode>('PEN');
  const [thresholdValidFrom, setThresholdValidFrom] = useState(() => businessDate());
  const [thresholdRef, setThresholdRef] = useState('');
  const [thresholdFeedback, setThresholdFeedback] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const createRateMutation = useMutation({
    mutationFn: createTaxRateItem,
    onSuccess: async () => {
      setRateDialogError(null);
      setRateDialogOpen(false);
      setRateFeedback({ tone: 'success', text: 'Tasa registrada correctamente.' });
      setRateRef('');
      await queryClient.invalidateQueries({ queryKey: ['config'] });
    },
    onError: (err) => {
      setRateDialogError(err instanceof Error ? err.message : 'No pudimos registrar la tasa.');
    },
  });

  const createThresholdMutation = useMutation({
    mutationFn: createLegalThresholdItem,
    onSuccess: async () => {
      setThresholdDialogError(null);
      setThresholdDialogOpen(false);
      setThresholdFeedback({ tone: 'success', text: 'Tope legal registrado correctamente.' });
      setThresholdRef('');
      await queryClient.invalidateQueries({ queryKey: ['config'] });
    },
    onError: (err) => {
      setThresholdDialogError(
        err instanceof Error ? err.message : 'No pudimos registrar el tope legal.',
      );
    },
  });

  function handleRateSubmit(event: React.FormEvent) {
    event.preventDefault();
    setRateFeedback(null);
    setRateDialogError(null);
    createRateMutation.mutate({
      kind: 'igv',
      rate: newRate.trim(),
      validFrom: rateValidFrom,
      legalReference: rateRef.trim(),
    });
  }

  function handleThresholdSubmit(event: React.FormEvent) {
    event.preventDefault();
    setThresholdFeedback(null);
    setThresholdDialogError(null);
    createThresholdMutation.mutate({
      kind: thresholdKind,
      amount: thresholdAmount.trim(),
      currency: thresholdCurrency,
      validFrom: thresholdValidFrom,
      legalReference: thresholdRef.trim(),
    });
  }

  const taxRateColumns = useMemo<ColumnDef<TaxRate, unknown>[]>(
    () => [
      {
        id: 'percentageLabel',
        accessorKey: 'percentageLabel',
        meta: { label: 'Tasa y vigencia', hideable: false, cellClassName: 'whitespace-normal' },
        header: 'Tasa y vigencia',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-bold text-foreground">
                  IGV {item.percentageLabel}
                </span>
                <Badge variant={item.isActive ? 'success' : 'neutral'}>
                  {item.isActive ? 'Vigente' : 'Histórica'}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Desde {item.validFrom}
                {item.validTo ? ` hasta ${item.validTo}` : ' en adelante'}
                {item.legalReference ? ` · ${item.legalReference}` : ''}
              </p>
            </div>
          );
        },
      },
      {
        id: 'validFrom',
        accessorKey: 'validFrom',
        meta: { label: 'Vigencia desde', cellClassName: 'font-mono text-xs tabular-nums' },
        header: 'Vigencia desde',
      },
      {
        id: 'rate',
        accessorKey: 'rate',
        meta: {
          label: 'Factor',
          align: 'right',
          cellClassName: 'font-mono tabular-nums text-muted-foreground',
        },
        header: 'Factor',
      },
    ],
    [],
  );

  const thresholdColumns = useMemo<ColumnDef<LegalThreshold, unknown>[]>(
    () => [
      {
        id: 'kind',
        accessorFn: (row) => LEGAL_THRESHOLD_LABELS[row.kind],
        meta: { label: 'Regla y vigencia', hideable: false, cellClassName: 'whitespace-normal' },
        header: 'Regla y vigencia',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-bold text-foreground">
                  {LEGAL_THRESHOLD_LABELS[item.kind]}
                </span>
                <Badge variant={item.isActive ? 'success' : 'neutral'}>
                  {item.isActive ? 'Vigente' : 'Histórico'}
                </Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Desde {item.validFrom}
                {item.validTo ? ` hasta ${item.validTo}` : ' en adelante'}
                {item.legalReference ? ` · ${item.legalReference}` : ''}
              </p>
            </div>
          );
        },
      },
      {
        id: 'validFrom',
        accessorKey: 'validFrom',
        meta: { label: 'Vigencia desde', cellClassName: 'font-mono text-xs tabular-nums' },
        header: 'Vigencia desde',
      },
      {
        id: 'amount',
        accessorFn: (row) => Number.parseFloat(row.amount) || 0,
        meta: { label: 'Monto límite', align: 'right', hideable: false },
        header: 'Monto límite',
        cell: ({ row }) => (
          <span className="font-mono text-base font-bold text-foreground tabular-nums">
            {row.original.currency === 'PEN' ? 'S/' : 'US$'} {row.original.amount}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-xl font-bold text-foreground">{UI_COPY.config.taxes.title}</h2>
        <p className="text-sm text-muted-foreground">{UI_COPY.config.taxes.subtitle}</p>
      </div>

      <Card className="space-y-4">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-lg">
            <h3>{UI_COPY.config.taxes.taxRatesSectionTitle}</h3>
          </CardTitle>
          {!readOnly ? (
            <Button
              type="button"
              data-testid="open-new-tax-rate-button"
              onClick={() => {
                setRateDialogError(null);
                setRateFeedback(null);
                setRateDialogOpen(true);
              }}
              className="w-full sm:w-auto"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{UI_COPY.config.taxes.newTaxRateButton}</span>
            </Button>
          ) : null}
        </CardHeader>

        <CardContent className="space-y-4">
          {rateFeedback ? <Alert tone={rateFeedback.tone}>{rateFeedback.text}</Alert> : null}

          <DataTable
            tableId="config-tax-rates"
            columns={taxRateColumns}
            data={taxRatesQuery.data?.items ?? []}
            getRowId={(row) => row.id}
            defaultPageSize={10}
            isLoading={taxRatesQuery.isLoading}
            isFetching={taxRatesQuery.isFetching}
            errorMessage={taxRatesQuery.error ? 'No pudimos cargar las tasas de IGV.' : null}
            emptyTitle="Sin tasas registradas"
            hidePaginationWhenSinglePage
            labels={UI_COPY.dataTable}
          />
        </CardContent>
      </Card>

      <Card className="space-y-4">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle className="text-lg">
            <h3>{UI_COPY.config.taxes.thresholdsSectionTitle}</h3>
          </CardTitle>
          {!readOnly ? (
            <Button
              type="button"
              data-testid="open-new-threshold-button"
              onClick={() => {
                setThresholdDialogError(null);
                setThresholdFeedback(null);
                setThresholdDialogOpen(true);
              }}
              className="w-full sm:w-auto"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{UI_COPY.config.taxes.newThresholdButton}</span>
            </Button>
          ) : null}
        </CardHeader>

        <CardContent className="space-y-4">
          {thresholdFeedback ? (
            <Alert tone={thresholdFeedback.tone}>{thresholdFeedback.text}</Alert>
          ) : null}

          <DataTable
            tableId="config-legal-thresholds"
            columns={thresholdColumns}
            data={thresholdsQuery.data?.items ?? []}
            getRowId={(row) => row.id}
            defaultPageSize={10}
            isLoading={thresholdsQuery.isLoading}
            isFetching={thresholdsQuery.isFetching}
            errorMessage={thresholdsQuery.error ? 'No pudimos cargar los topes legales.' : null}
            emptyTitle="Sin topes registrados"
            hidePaginationWhenSinglePage
            labels={UI_COPY.dataTable}
          />
        </CardContent>
      </Card>

      {!readOnly ? (
        <>
          <Dialog
            open={rateDialogOpen}
            onOpenChange={(open) => {
              if (createRateMutation.isPending) return;
              setRateDialogOpen(open);
              setRateDialogError(null);
            }}
          >
            <DialogContent className="bg-card sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>{UI_COPY.config.taxes.newTaxRateTitle}</DialogTitle>
              </DialogHeader>

              <form onSubmit={handleRateSubmit} className="grid gap-4 sm:grid-cols-2">
                {rateDialogError ? (
                  <div className="sm:col-span-2">
                    <Alert tone="error">{rateDialogError}</Alert>
                  </div>
                ) : null}
                <div className="space-y-1">
                  <Label htmlFor="tax-rate-input">{UI_COPY.config.taxes.rateLabel}</Label>
                  <Input
                    id="tax-rate-input"
                    value={newRate}
                    onChange={(e) => setNewRate(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="tax-rate-date">{UI_COPY.config.taxes.validFromLabel}</Label>
                  <Input
                    id="tax-rate-date"
                    type="date"
                    value={rateValidFrom}
                    onChange={(e) => setRateValidFrom(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="tax-rate-ref">{UI_COPY.config.taxes.legalReferenceLabel}</Label>
                  <Input
                    id="tax-rate-ref"
                    value={rateRef}
                    onChange={(e) => setRateRef(e.target.value)}
                    placeholder="Ej. Ley N.° ..."
                    required
                    minLength={3}
                  />
                </div>
                <DialogFooter className="sm:col-span-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={createRateMutation.isPending}
                    onClick={() => {
                      setRateDialogOpen(false);
                      setRateDialogError(null);
                    }}
                  >
                    <span>{UI_COPY.config.taxes.cancelButton}</span>
                  </Button>
                  <Button type="submit" disabled={createRateMutation.isPending}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{UI_COPY.config.taxes.saveRuleButton}</span>
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>

          <Dialog
            open={thresholdDialogOpen}
            onOpenChange={(open) => {
              if (createThresholdMutation.isPending) return;
              setThresholdDialogOpen(open);
              setThresholdDialogError(null);
            }}
          >
            <DialogContent className="bg-card sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>{UI_COPY.config.taxes.newThresholdTitle}</DialogTitle>
              </DialogHeader>

              <form onSubmit={handleThresholdSubmit} className="grid gap-4 sm:grid-cols-2">
                {thresholdDialogError ? (
                  <div className="sm:col-span-2">
                    <Alert tone="error">{thresholdDialogError}</Alert>
                  </div>
                ) : null}
                <div className="space-y-1">
                  <Label htmlFor="threshold-kind">{UI_COPY.config.taxes.thresholdKindLabel}</Label>
                  <Select
                    id="threshold-kind"
                    value={thresholdKind}
                    onChange={(e) => setThresholdKind(e.target.value as ThresholdKind)}
                  >
                    <option value="banking_law">{LEGAL_THRESHOLD_LABELS.banking_law}</option>
                    <option value="unidentified_boleta">
                      {LEGAL_THRESHOLD_LABELS.unidentified_boleta}
                    </option>
                    <option value="uit">{LEGAL_THRESHOLD_LABELS.uit}</option>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="threshold-currency">{UI_COPY.config.taxes.currencyLabel}</Label>
                  <Select
                    id="threshold-currency"
                    value={thresholdCurrency}
                    onChange={(e) => setThresholdCurrency(e.target.value as CurrencyCode)}
                  >
                    <option value="PEN">Soles (PEN)</option>
                    <option value="USD">Dólares (USD)</option>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="threshold-amount">{UI_COPY.config.taxes.amountLabel}</Label>
                  <Input
                    id="threshold-amount"
                    value={thresholdAmount}
                    onChange={(e) => setThresholdAmount(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="threshold-date">{UI_COPY.config.taxes.validFromLabel}</Label>
                  <Input
                    id="threshold-date"
                    type="date"
                    value={thresholdValidFrom}
                    onChange={(e) => setThresholdValidFrom(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="threshold-ref">{UI_COPY.config.taxes.legalReferenceLabel}</Label>
                  <Input
                    id="threshold-ref"
                    value={thresholdRef}
                    onChange={(e) => setThresholdRef(e.target.value)}
                    placeholder="Ej. D.S. N.° ..."
                    required
                    minLength={3}
                  />
                </div>
                <DialogFooter className="sm:col-span-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={createThresholdMutation.isPending}
                    onClick={() => {
                      setThresholdDialogOpen(false);
                      setThresholdDialogError(null);
                    }}
                  >
                    <span>{UI_COPY.config.taxes.cancelButton}</span>
                  </Button>
                  <Button type="submit" disabled={createThresholdMutation.isPending}>
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>{UI_COPY.config.taxes.saveRuleButton}</span>
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </>
      ) : null}

      <RecentChangesPanel readOnly={readOnly} />
    </div>
  );
}

export default function ConfigTaxesPage() {
  return (
    <ConfigLayout>{(_me, readOnly) => <TaxesAndThresholdsView readOnly={readOnly} />}</ConfigLayout>
  );
}
