'use client';

import { NUMBERING_MODE_LABELS, UI_COPY, VOUCHER_TYPE_LABELS } from '@gestion-comercial/copy';
import {
  businessDate,
  formatVoucherId,
  nextCorrelativo,
  normalizeSeriesCode,
} from '@gestion-comercial/domain';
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
import { CheckCircle2, Edit3, Lock, Plus, Star } from 'lucide-react';
import { useState } from 'react';
import {
  closeVoucherSeriesItem,
  createVoucherSeriesItem,
  fetchVoucherSeries,
  patchVoucherSeriesItem,
  type VoucherSeries,
} from '../../lib/api';

type VoucherTypeKey = '01' | '03' | '07' | '08' | '12';
type NumberingModeKey = 'auto' | 'manual';

const VOUCHER_TYPE_ORDER: VoucherTypeKey[] = ['01', '03', '07', '08', '12'];

interface VoucherSeriesSetupStepProps {
  readOnly?: boolean;
  wizardMode?: boolean;
  onChanged?: () => void;
}

export function VoucherSeriesSetupStep({
  readOnly = false,
  wizardMode = false,
  onChanged,
}: VoucherSeriesSetupStepProps) {
  const queryClient = useQueryClient();

  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [voucherType, setVoucherType] = useState<VoucherTypeKey>(wizardMode ? '03' : '01');
  const [seriesCode, setSeriesCode] = useState(wizardMode ? 'B001' : 'F001');
  const [numberingMode, setNumberingMode] = useState<NumberingModeKey>('auto');
  const [lastUsedInput, setLastUsedInput] = useState('0');
  const [validFrom, setValidFrom] = useState(() => businessDate());
  const [externalSystem, setExternalSystem] = useState('');
  const [isDefault, setIsDefault] = useState(true);
  const [formMessage, setFormMessage] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const [adjustingSeries, setAdjustingSeries] = useState<VoucherSeries | null>(null);
  const [adjustNumberValue, setAdjustNumberValue] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  const [closingSeries, setClosingSeries] = useState<VoucherSeries | null>(null);
  const [closeValidTo, setCloseValidTo] = useState(() => businessDate());
  const [closeReason, setCloseReason] = useState('');

  const [actionError, setActionError] = useState<string | null>(null);

  const seriesQuery = useQuery({
    queryKey: ['config', 'voucher-series'],
    queryFn: fetchVoucherSeries,
  });

  const createMutation = useMutation({
    mutationFn: createVoucherSeriesItem,
    onSuccess: async (created) => {
      setDialogError(null);
      setCreateDialogOpen(false);
      setFormMessage({
        tone: 'success',
        text: `${UI_COPY.config.vouchers.createSuccess} (${created.series} · próximo: ${formatVoucherId(created.series, created.nextCorrelativo)})`,
      });
      setExternalSystem('');
      setLastUsedInput('0');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['config'] }),
        queryClient.invalidateQueries({ queryKey: ['setup', 'status'] }),
      ]);
      onChanged?.();
    },
    onError: (err) => {
      const message = err instanceof Error ? err.message : 'No pudimos guardar la serie.';
      if (wizardMode) {
        setFormMessage({ tone: 'error', text: message });
      } else {
        setDialogError(message);
      }
    },
  });

  const patchMutation = useMutation({
    mutationFn: (params: { id: string; body: Parameters<typeof patchVoucherSeriesItem>[1] }) =>
      patchVoucherSeriesItem(params.id, params.body),
    onSuccess: async () => {
      setActionError(null);
      setAdjustingSeries(null);
      setAdjustReason('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['config'] }),
        queryClient.invalidateQueries({ queryKey: ['setup', 'status'] }),
      ]);
      onChanged?.();
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'No pudimos actualizar la serie.');
    },
  });

  const closeMutation = useMutation({
    mutationFn: (params: { id: string; body: Parameters<typeof closeVoucherSeriesItem>[1] }) =>
      closeVoucherSeriesItem(params.id, params.body),
    onSuccess: async () => {
      setActionError(null);
      setClosingSeries(null);
      setCloseReason('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['config'] }),
        queryClient.invalidateQueries({ queryKey: ['setup', 'status'] }),
      ]);
      onChanged?.();
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : 'No pudimos cerrar la serie.');
    },
  });

  function handleVoucherTypeChange(nextType: VoucherTypeKey) {
    setVoucherType(nextType);
    if (nextType === '01' && !seriesCode.startsWith('F')) {
      setSeriesCode('F001');
    } else if (nextType === '03' && !seriesCode.startsWith('B')) {
      setSeriesCode('B001');
    } else if (nextType === '07' && !seriesCode.startsWith('F') && !seriesCode.startsWith('B')) {
      setSeriesCode('FC01');
    } else if (nextType === '08' && !seriesCode.startsWith('F') && !seriesCode.startsWith('B')) {
      setSeriesCode('FD01');
    } else if (nextType === '12') {
      setSeriesCode('T001');
    }
  }

  const parsedLastUsed = Number.parseInt(lastUsedInput || '0', 10);
  let previewVoucher = '—';
  try {
    const normalized = normalizeSeriesCode(seriesCode);
    if (
      /^[A-Z0-9]{4}$/.test(normalized) &&
      Number.isInteger(parsedLastUsed) &&
      parsedLastUsed >= 0
    ) {
      previewVoucher = formatVoucherId(normalized, nextCorrelativo(parsedLastUsed, 1));
    }
  } catch {
    previewVoucher = '—';
  }

  function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFormMessage(null);
    setDialogError(null);

    const lastUsedNumber = Number.parseInt(lastUsedInput.trim() || '0', 10);
    if (!Number.isInteger(lastUsedNumber) || lastUsedNumber < 0) {
      const message = 'El último número usado debe ser un entero mayor o igual a 0.';
      if (wizardMode) {
        setFormMessage({ tone: 'error', text: message });
      } else {
        setDialogError(message);
      }
      return;
    }

    createMutation.mutate({
      voucherType,
      series: normalizeSeriesCode(seriesCode),
      numberingMode,
      startingCorrelativo: 1,
      lastUsedCorrelativo: lastUsedNumber,
      validFrom,
      isDefault,
      externalSystem: externalSystem.trim() || null,
    });
  }

  function handleAdjustSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!adjustingSeries) return;
    setActionError(null);

    const nextLastUsed = Number.parseInt(adjustNumberValue.trim(), 10);
    if (!Number.isInteger(nextLastUsed) || nextLastUsed < 0) {
      setActionError('Ingresa un número entero válido mayor o igual a 0.');
      return;
    }

    patchMutation.mutate({
      id: adjustingSeries.id,
      body: {
        lastUsedCorrelativo: nextLastUsed,
        reason: adjustReason.trim(),
      },
    });
  }

  function handleCloseSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!closingSeries) return;
    setActionError(null);

    closeMutation.mutate({
      id: closingSeries.id,
      body: {
        validTo: closeValidTo,
        reason: closeReason.trim(),
      },
    });
  }

  const allSeries = seriesQuery.data?.items ?? [];

  const createSeriesFields = (
    <>
      <div className="space-y-1.5">
        <Label htmlFor="series-voucher-type">{UI_COPY.config.vouchers.voucherTypeLabel}</Label>
        <Select
          id="series-voucher-type"
          value={voucherType}
          onChange={(e) => handleVoucherTypeChange(e.target.value as VoucherTypeKey)}
        >
          {VOUCHER_TYPE_ORDER.map((typeCode) => (
            <option key={typeCode} value={typeCode}>
              {VOUCHER_TYPE_LABELS[typeCode]} ({typeCode})
            </option>
          ))}
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="series-code">{UI_COPY.config.vouchers.seriesLabel}</Label>
        <Input
          id="series-code"
          value={seriesCode}
          maxLength={4}
          onChange={(e) => setSeriesCode(e.target.value.toUpperCase())}
          placeholder={UI_COPY.config.vouchers.seriesPlaceholder}
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="series-mode">{UI_COPY.config.vouchers.numberingModeLabel}</Label>
        <Select
          id="series-mode"
          value={numberingMode}
          onChange={(e) => setNumberingMode(e.target.value as NumberingModeKey)}
        >
          <option value="auto">{NUMBERING_MODE_LABELS.auto}</option>
          <option value="manual">{NUMBERING_MODE_LABELS.manual}</option>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="series-last-used">{UI_COPY.config.vouchers.startingQuestionLabel}</Label>
        <Input
          id="series-last-used"
          type="number"
          min={0}
          step={1}
          value={lastUsedInput}
          onChange={(e) => setLastUsedInput(e.target.value)}
          required
        />
        <p className="text-xs text-muted-foreground">
          {UI_COPY.config.vouchers.startingQuestionHint}
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="series-valid-from">{UI_COPY.config.vouchers.validFromLabel}</Label>
        <Input
          id="series-valid-from"
          type="date"
          value={validFrom}
          onChange={(e) => setValidFrom(e.target.value)}
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="series-external-system">
          {UI_COPY.config.vouchers.externalSystemLabel}
        </Label>
        <Input
          id="series-external-system"
          value={externalSystem}
          onChange={(e) => setExternalSystem(e.target.value)}
          placeholder={UI_COPY.config.vouchers.externalSystemPlaceholder}
        />
      </div>

      <div className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-muted/40 p-3.5 sm:col-span-2 sm:flex-row sm:items-center">
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-semibold text-foreground">
          <input
            type="checkbox"
            checked={isDefault}
            onChange={(e) => setIsDefault(e.target.checked)}
            className="h-5 w-5 rounded border-input text-primary focus:ring-2 focus:ring-ring"
          />
          <span>{UI_COPY.config.vouchers.isDefaultLabel}</span>
        </label>

        <div className="text-sm text-foreground">
          <span className="font-medium text-muted-foreground">
            {UI_COPY.config.vouchers.previewNextLabel}:{' '}
          </span>
          <span className="font-mono font-bold tabular-nums text-foreground">{previewVoucher}</span>
        </div>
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
        <Card className="space-y-4 border-primary/30 bg-primary/5">
          <CardHeader className="pb-2">
            <CardTitle className="text-lg">{UI_COPY.setupWizard.voucherQuestionTitle}</CardTitle>
            <CardDescription>{UI_COPY.setupWizard.voucherQuestionHint}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              data-testid="wizard-voucher-mode-auto"
              onClick={() => setNumberingMode('auto')}
              className={`flex min-h-12 cursor-pointer flex-col items-start justify-center rounded-xl border px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                numberingMode === 'auto'
                  ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                  : 'border-border bg-card text-foreground hover:bg-muted'
              }`}
            >
              <span className="text-base font-bold">{UI_COPY.setupWizard.voucherOptionAuto}</span>
              <span
                className={`text-xs ${
                  numberingMode === 'auto' ? 'text-primary-foreground/90' : 'text-muted-foreground'
                }`}
              >
                {NUMBERING_MODE_LABELS.auto}
              </span>
            </button>

            <button
              type="button"
              data-testid="wizard-voucher-mode-manual"
              onClick={() => setNumberingMode('manual')}
              className={`flex min-h-12 cursor-pointer flex-col items-start justify-center rounded-xl border px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                numberingMode === 'manual'
                  ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                  : 'border-border bg-card text-foreground hover:bg-muted'
              }`}
            >
              <span className="text-base font-bold">{UI_COPY.setupWizard.voucherOptionManual}</span>
              <span
                className={`text-xs ${
                  numberingMode === 'manual'
                    ? 'text-primary-foreground/90'
                    : 'text-muted-foreground'
                }`}
              >
                {NUMBERING_MODE_LABELS.manual}
              </span>
            </button>
          </CardContent>
        </Card>
      ) : null}

      {!readOnly && wizardMode ? (
        <Card className="space-y-5">
          <CardHeader>
            <CardTitle className="text-lg">{UI_COPY.config.vouchers.newSeriesTitle}</CardTitle>
            <CardDescription>{UI_COPY.config.vouchers.newSeriesHint}</CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {formMessage ? <Alert tone={formMessage.tone}>{formMessage.text}</Alert> : null}

            <form onSubmit={handleCreateSubmit} className="grid gap-4 sm:grid-cols-2">
              {createSeriesFields}

              <div className="sm:col-span-2">
                <Button
                  type="submit"
                  disabled={createMutation.isPending}
                  className="w-full sm:w-auto"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {createMutation.isPending
                      ? UI_COPY.config.vouchers.creatingButton
                      : UI_COPY.config.vouchers.createButton}
                  </span>
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {!readOnly && !wizardMode ? (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <Button
            type="button"
            data-testid="open-new-series-button"
            onClick={openCreateDialog}
            className="w-full sm:w-auto"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{UI_COPY.config.vouchers.createButton}</span>
          </Button>
        </div>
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
          <DialogContent className="bg-card sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{UI_COPY.config.vouchers.newSeriesTitle}</DialogTitle>
              <DialogDescription>{UI_COPY.config.vouchers.newSeriesHint}</DialogDescription>
            </DialogHeader>

            <form onSubmit={handleCreateSubmit} className="grid gap-4 sm:grid-cols-2">
              {dialogError ? (
                <div className="sm:col-span-2">
                  <Alert tone="error">{dialogError}</Alert>
                </div>
              ) : null}

              {createSeriesFields}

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
                  <span>{UI_COPY.config.vouchers.cancelButton}</span>
                </Button>
                <Button type="submit" disabled={createMutation.isPending}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {createMutation.isPending
                      ? UI_COPY.config.vouchers.creatingButton
                      : UI_COPY.config.vouchers.createButton}
                  </span>
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      {actionError && !adjustingSeries && !closingSeries ? (
        <Alert tone="error">{actionError}</Alert>
      ) : null}

      <Dialog
        open={Boolean(adjustingSeries)}
        onOpenChange={(open) => {
          if (!open) {
            setAdjustingSeries(null);
            setActionError(null);
          }
        }}
      >
        <DialogContent className="bg-card sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {UI_COPY.config.vouchers.adjustDialogTitle}: {adjustingSeries?.series}
            </DialogTitle>
            <DialogDescription>
              Todo ajuste en la numeración queda guardado en Cambios recientes junto al motivo.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleAdjustSubmit} className="space-y-4">
            {actionError ? <Alert tone="error">{actionError}</Alert> : null}

            <div className="space-y-1.5">
              <Label htmlFor="adjust-last-used">
                {UI_COPY.config.vouchers.adjustNumberInputLabel}
              </Label>
              <Input
                id="adjust-last-used"
                type="number"
                min={(adjustingSeries?.startingCorrelativo ?? 1) - 1}
                step={1}
                value={adjustNumberValue}
                onChange={(e) => setAdjustNumberValue(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="adjust-reason">{UI_COPY.config.vouchers.reasonLabel}</Label>
              <Input
                id="adjust-reason"
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder={UI_COPY.config.vouchers.reasonPlaceholder}
                required
                minLength={3}
              />
            </div>

            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  setAdjustingSeries(null);
                  setActionError(null);
                }}
              >
                <span>{UI_COPY.config.vouchers.cancelButton}</span>
              </Button>
              <Button type="submit" disabled={patchMutation.isPending}>
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.config.vouchers.confirmButton}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(closingSeries)}
        onOpenChange={(open) => {
          if (!open) {
            setClosingSeries(null);
            setActionError(null);
          }
        }}
      >
        <DialogContent className="bg-card sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {UI_COPY.config.vouchers.closeDialogTitle}: {closingSeries?.series}
            </DialogTitle>
            <DialogDescription>
              Al cerrar una serie se conserva su historial, pero ya no se emitirán nuevos
              comprobantes con ella.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCloseSubmit} className="space-y-4">
            {actionError ? <Alert tone="error">{actionError}</Alert> : null}

            <div className="space-y-1.5">
              <Label htmlFor="close-valid-to">{UI_COPY.config.vouchers.closeDateLabel}</Label>
              <Input
                id="close-valid-to"
                type="date"
                min={closingSeries?.validFrom}
                value={closeValidTo}
                onChange={(e) => setCloseValidTo(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="close-reason">{UI_COPY.config.vouchers.reasonLabel}</Label>
              <Input
                id="close-reason"
                value={closeReason}
                onChange={(e) => setCloseReason(e.target.value)}
                placeholder={UI_COPY.config.vouchers.reasonPlaceholder}
                required
                minLength={3}
              />
            </div>

            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  setClosingSeries(null);
                  setActionError(null);
                }}
              >
                <span>{UI_COPY.config.vouchers.cancelButton}</span>
              </Button>
              <Button type="submit" disabled={closeMutation.isPending}>
                <Lock className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.config.vouchers.confirmButton}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {seriesQuery.isLoading ? (
        <Card>
          <p className="text-sm text-muted-foreground">Cargando tus series de comprobantes...</p>
        </Card>
      ) : seriesQuery.error ? (
        <Alert tone="error">No pudimos cargar las series de comprobantes.</Alert>
      ) : allSeries.length === 0 ? (
        <Card className="space-y-3 border-dashed text-center">
          <h3 className="text-base font-bold text-foreground">
            {UI_COPY.config.vouchers.emptyTitle}
          </h3>
          <p className="text-sm text-muted-foreground">
            {UI_COPY.config.vouchers.emptyDescription}
          </p>
          {!readOnly && !wizardMode ? (
            <div>
              <Button type="button" onClick={openCreateDialog}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{UI_COPY.config.vouchers.createButton}</span>
              </Button>
            </div>
          ) : null}
        </Card>
      ) : (
        <div className="space-y-4">
          {VOUCHER_TYPE_ORDER.map((typeCode) => {
            const group = allSeries.filter((item) => item.voucherType === typeCode);
            if (group.length === 0) return null;

            return (
              <Card key={typeCode} className="space-y-4">
                <CardHeader>
                  <CardTitle className="text-lg">
                    <h3>
                      {VOUCHER_TYPE_LABELS[typeCode]} ({typeCode})
                    </h3>
                  </CardTitle>
                </CardHeader>

                <Separator />

                <CardContent>
                  <ul className="divide-y divide-border">
                    {group.map((item) => {
                      const nextFormatted = formatVoucherId(item.series, item.nextCorrelativo);
                      return (
                        <li
                          key={item.id}
                          data-testid={`series-row-${item.series}`}
                          className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 lg:flex-row lg:items-center lg:justify-between"
                        >
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-lg font-bold text-foreground">
                                {item.series}
                              </span>
                              <Badge variant={item.isActive ? 'success' : 'neutral'}>
                                {item.isActive
                                  ? UI_COPY.config.vouchers.activeBadge
                                  : UI_COPY.config.vouchers.closedBadge}
                              </Badge>
                              {item.isDefault ? (
                                <Badge variant="info">{UI_COPY.config.vouchers.defaultBadge}</Badge>
                              ) : null}
                              <Badge variant="neutral">
                                {item.numberingMode === 'auto' ? 'Automática' : 'Manual'}
                              </Badge>
                              {item.externalSystem ? (
                                <span className="text-xs font-medium text-muted-foreground">
                                  Sistema: {item.externalSystem}
                                </span>
                              ) : null}
                            </div>

                            <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
                              <span>
                                {UI_COPY.config.vouchers.lastUsedLabel}:{' '}
                                <strong className="font-mono tabular-nums text-foreground">
                                  {item.lastUsedCorrelativo}
                                </strong>
                              </span>
                              <span>
                                {UI_COPY.config.vouchers.nextNumberLabel}:{' '}
                                <strong className="font-mono tabular-nums text-foreground">
                                  {nextFormatted}
                                </strong>
                              </span>
                              <span>
                                {UI_COPY.config.vouchers.validityLabel}: {item.validFrom}
                                {item.validTo ? ` hasta ${item.validTo}` : ' en adelante'}
                              </span>
                            </div>
                          </div>

                          {!readOnly && item.isActive ? (
                            <div className="flex flex-wrap gap-2">
                              {!item.isDefault ? (
                                <Button
                                  variant="outline"
                                  onClick={() =>
                                    patchMutation.mutate({
                                      id: item.id,
                                      body: {
                                        isDefault: true,
                                        reason: `Serie ${item.series} marcada como predeterminada`,
                                      },
                                    })
                                  }
                                  disabled={patchMutation.isPending}
                                  className="text-sm"
                                >
                                  <Star className="h-4 w-4" aria-hidden="true" />
                                  <span>{UI_COPY.config.vouchers.setDefaultButton}</span>
                                </Button>
                              ) : null}

                              <Button
                                variant="outline"
                                onClick={() => {
                                  setActionError(null);
                                  setClosingSeries(null);
                                  setAdjustingSeries(item);
                                  setAdjustNumberValue(String(item.lastUsedCorrelativo));
                                  setAdjustReason('');
                                }}
                                className="text-sm"
                              >
                                <Edit3 className="h-4 w-4" aria-hidden="true" />
                                <span>{UI_COPY.config.vouchers.adjustNumberButton}</span>
                              </Button>

                              <Button
                                variant="outline"
                                onClick={() => {
                                  setActionError(null);
                                  setAdjustingSeries(null);
                                  setClosingSeries(item);
                                  setCloseValidTo(businessDate());
                                  setCloseReason('');
                                }}
                                className="text-sm"
                              >
                                <Lock className="h-4 w-4" aria-hidden="true" />
                                <span>{UI_COPY.config.vouchers.closeSeriesButton}</span>
                              </Button>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
