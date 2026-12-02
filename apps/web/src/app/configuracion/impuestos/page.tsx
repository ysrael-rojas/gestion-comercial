'use client';

import { LEGAL_THRESHOLD_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { businessDate } from '@gestion-comercial/domain';
import { Alert, Badge, Button, Card, Input, Label, Select } from '@gestion-comercial/ui-web';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { ConfigLayout } from '../../../components/config/config-layout';
import { RecentChangesPanel } from '../../../components/config/recent-changes-panel';
import {
  createLegalThresholdItem,
  createTaxRateItem,
  fetchLegalThresholds,
  fetchTaxRates,
  type LegalThreshold,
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

  const [newRate, setNewRate] = useState('0.1800');
  const [rateValidFrom, setRateValidFrom] = useState(() => businessDate());
  const [rateRef, setRateRef] = useState('');
  const [rateFeedback, setRateFeedback] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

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
      setRateFeedback({ tone: 'success', text: 'Tasa registrada correctamente.' });
      setRateRef('');
      await queryClient.invalidateQueries({ queryKey: ['config'] });
    },
    onError: (err) => {
      setRateFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'No pudimos registrar la tasa.',
      });
    },
  });

  const createThresholdMutation = useMutation({
    mutationFn: createLegalThresholdItem,
    onSuccess: async () => {
      setThresholdFeedback({ tone: 'success', text: 'Tope legal registrado correctamente.' });
      setThresholdRef('');
      await queryClient.invalidateQueries({ queryKey: ['config'] });
    },
    onError: (err) => {
      setThresholdFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'No pudimos registrar el tope legal.',
      });
    },
  });

  function handleRateSubmit(event: React.FormEvent) {
    event.preventDefault();
    setRateFeedback(null);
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
    createThresholdMutation.mutate({
      kind: thresholdKind,
      amount: thresholdAmount.trim(),
      currency: thresholdCurrency,
      validFrom: thresholdValidFrom,
      legalReference: thresholdRef.trim(),
    });
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-xl font-bold text-slate-900">{UI_COPY.config.taxes.title}</h2>
        <p className="text-sm text-slate-700">{UI_COPY.config.taxes.subtitle}</p>
      </div>

      <Card className="space-y-4">
        <h3 className="text-lg font-bold text-slate-900">
          {UI_COPY.config.taxes.taxRatesSectionTitle}
        </h3>

        {taxRatesQuery.isLoading ? (
          <p className="text-sm text-slate-700">Cargando tasas de IGV...</p>
        ) : taxRatesQuery.error ? (
          <Alert tone="error">No pudimos cargar las tasas de IGV.</Alert>
        ) : (
          <ul className="divide-y divide-slate-200">
            {(taxRatesQuery.data?.items ?? []).map((item) => (
              <li
                key={item.id}
                className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-slate-950">
                      IGV {item.percentageLabel}
                    </span>
                    <Badge variant={item.isActive ? 'success' : 'neutral'}>
                      {item.isActive ? 'Vigente' : 'Histórica'}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-700">
                    Desde {item.validFrom}
                    {item.validTo ? ` hasta ${item.validTo}` : ' en adelante'}
                    {item.legalReference ? ` · ${item.legalReference}` : ''}
                  </p>
                </div>
                <span className="font-mono text-sm text-slate-700">Factor: {item.rate}</span>
              </li>
            ))}
          </ul>
        )}

        {!readOnly ? (
          <form
            onSubmit={handleRateSubmit}
            className="grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-3"
          >
            {rateFeedback ? (
              <div className="sm:col-span-3">
                <Alert tone={rateFeedback.tone}>{rateFeedback.text}</Alert>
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
            <div className="space-y-1">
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
            <div className="sm:col-span-3">
              <Button type="submit" disabled={createRateMutation.isPending}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.config.taxes.saveRuleButton}</span>
              </Button>
            </div>
          </form>
        ) : null}
      </Card>

      <Card className="space-y-4">
        <h3 className="text-lg font-bold text-slate-900">
          {UI_COPY.config.taxes.thresholdsSectionTitle}
        </h3>

        {thresholdsQuery.isLoading ? (
          <p className="text-sm text-slate-700">Cargando topes legales...</p>
        ) : thresholdsQuery.error ? (
          <Alert tone="error">No pudimos cargar los topes legales.</Alert>
        ) : (
          <ul className="divide-y divide-slate-200">
            {(thresholdsQuery.data?.items ?? []).map((item) => (
              <li
                key={item.id}
                className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-bold text-slate-950">
                      {LEGAL_THRESHOLD_LABELS[item.kind]}
                    </span>
                    <Badge variant={item.isActive ? 'success' : 'neutral'}>
                      {item.isActive ? 'Vigente' : 'Histórico'}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-700">
                    Desde {item.validFrom}
                    {item.validTo ? ` hasta ${item.validTo}` : ' en adelante'}
                    {item.legalReference ? ` · ${item.legalReference}` : ''}
                  </p>
                </div>
                <span className="font-mono text-base font-bold text-slate-950">
                  {item.currency === 'PEN' ? 'S/' : 'US$'} {item.amount}
                </span>
              </li>
            ))}
          </ul>
        )}

        {!readOnly ? (
          <form
            onSubmit={handleThresholdSubmit}
            className="grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2"
          >
            {thresholdFeedback ? (
              <div className="sm:col-span-2">
                <Alert tone={thresholdFeedback.tone}>{thresholdFeedback.text}</Alert>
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
            <div className="sm:col-span-2">
              <Button type="submit" disabled={createThresholdMutation.isPending}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.config.taxes.saveRuleButton}</span>
              </Button>
            </div>
          </form>
        ) : null}
      </Card>

      <RecentChangesPanel readOnly={readOnly} />
    </div>
  );
}

export default function ConfigTaxesPage() {
  return (
    <ConfigLayout>{(_me, readOnly) => <TaxesAndThresholdsView readOnly={readOnly} />}</ConfigLayout>
  );
}
