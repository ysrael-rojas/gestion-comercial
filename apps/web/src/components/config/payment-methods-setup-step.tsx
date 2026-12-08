'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '@gestion-comercial/ui-web';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, CheckCircle2, Save } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  ApiError,
  fetchPaymentMethodsConfig,
  type PaymentMethodConfigItem,
  savePaymentMethodsConfig,
} from '../../lib/api';
import { PaymentMethodIcon } from '../payments/payment-method-icon';

interface EditableMethodItem {
  method: PaymentMethodConfigItem['method'];
  defaultLabel: string;
  isEnabled: boolean;
  requiresReference: boolean;
  labelOverride: string;
  isCreditDeferred: boolean;
  hasCompatibleAccount: boolean;
  compatibleAccountName: string | null;
}

interface PaymentMethodsSetupStepProps {
  readOnly?: boolean;
  onSaved?: () => void;
}

function toEditableItems(items: ReadonlyArray<PaymentMethodConfigItem>): EditableMethodItem[] {
  return [...items]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map((item) => ({
      method: item.method,
      defaultLabel: item.defaultLabel,
      isEnabled: item.isEnabled,
      requiresReference: item.requiresReference,
      labelOverride: item.labelOverride ?? '',
      isCreditDeferred: item.isCreditDeferred,
      hasCompatibleAccount: item.hasCompatibleAccount,
      compatibleAccountName: item.compatibleAccountName,
    }));
}

export function PaymentMethodsSetupStep({
  readOnly = false,
  onSaved,
}: PaymentMethodsSetupStepProps) {
  const queryClient = useQueryClient();
  const copy = UI_COPY.paymentMethodsConfig;

  const [draftItems, setDraftItems] = useState<EditableMethodItem[]>([]);
  const [dirty, setDirty] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(
    null,
  );

  const configQuery = useQuery({
    queryKey: ['config', 'payment-methods'],
    queryFn: fetchPaymentMethodsConfig,
  });

  useEffect(() => {
    if (configQuery.data && !dirty) {
      setDraftItems(toEditableItems(configQuery.data.items));
    }
  }, [configQuery.data, dirty]);

  const saveMutation = useMutation({
    mutationFn: () =>
      savePaymentMethodsConfig({
        items: draftItems.map((item, idx) => ({
          method: item.method,
          isEnabled: item.isCreditDeferred ? false : item.isEnabled,
          displayOrder: idx + 1,
          requiresReference: item.requiresReference,
          labelOverride: item.labelOverride.trim() || null,
        })),
      }),
    onSuccess: async (updated) => {
      setDirty(false);
      setDraftItems(toEditableItems(updated.items));
      setFeedback({ tone: 'success', text: copy.saveSuccess });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['config', 'payment-methods'] }),
        queryClient.invalidateQueries({ queryKey: ['config', 'audit-log'] }),
        queryClient.invalidateQueries({ queryKey: ['setup', 'status'] }),
      ]);
      onSaved?.();
    },
    onError: (err) => {
      setFeedback({
        tone: 'error',
        text:
          err instanceof ApiError
            ? err.message
            : 'No pudimos guardar las formas de pago. Inténtalo de nuevo.',
      });
    },
  });

  function moveItem(index: number, delta: -1 | 1) {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= draftItems.length) return;
    setDraftItems((prev) => {
      const next = [...prev];
      const current = next[index];
      const target = next[targetIndex];
      if (!current || !target) return prev;
      next[index] = target;
      next[targetIndex] = current;
      return next;
    });
    setDirty(true);
    setFeedback(null);
  }

  function updateItem(index: number, patch: Partial<EditableMethodItem>) {
    setDraftItems((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    );
    setDirty(true);
    setFeedback(null);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setFeedback(null);
    saveMutation.mutate();
  }

  if (configQuery.isLoading && draftItems.length === 0) {
    return (
      <Card aria-busy="true">
        <div className="space-y-3 py-4">
          <div className="h-5 w-48 animate-pulse rounded bg-muted" />
          <div className="h-24 w-full animate-pulse rounded bg-muted" />
        </div>
      </Card>
    );
  }

  if (configQuery.error) {
    return (
      <Alert tone="error">
        {configQuery.error instanceof Error
          ? configQuery.error.message
          : 'No pudimos cargar las formas de pago.'}
      </Alert>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{copy.stepTitle}</CardTitle>
        <CardDescription>{copy.stepSubtitle}</CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">
        <p className="rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground">
          {copy.wizardHint}
        </p>

        {feedback ? (
          <Alert tone={feedback.tone}>
            <span className="inline-flex items-center gap-2">
              {feedback.tone === 'success' ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : null}
              <span>{feedback.text}</span>
            </span>
          </Alert>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4">
          <ul className="space-y-3">
            {draftItems.map((item, index) => {
              const effectiveTitle = item.labelOverride.trim() || item.defaultLabel;
              const isFirst = index === 0;
              const isLast = index === draftItems.length - 1;

              return (
                <li
                  key={item.method}
                  data-testid={`payment-method-config-${item.method}`}
                  className={`rounded-xl border p-4 transition-colors ${
                    item.isEnabled
                      ? 'border-border bg-card shadow-xs'
                      : 'border-border/70 bg-muted/30'
                  }`}
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex items-start gap-3">
                      <span
                        className={`inline-flex size-11 shrink-0 items-center justify-center rounded-lg ${
                          item.isEnabled
                            ? 'bg-primary/10 text-primary'
                            : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        <PaymentMethodIcon method={item.method} className="h-5 w-5" />
                      </span>

                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-muted-foreground tabular-nums">
                            #{index + 1}
                          </span>
                          <span className="text-base font-bold text-foreground">
                            {effectiveTitle}
                          </span>
                          {item.labelOverride.trim() &&
                          item.labelOverride.trim() !== item.defaultLabel ? (
                            <Badge variant="neutral">{item.defaultLabel}</Badge>
                          ) : null}
                          {item.isCreditDeferred ? (
                            <Badge variant="warning">{UI_COPY.collect.deferredCreditBadge}</Badge>
                          ) : null}
                        </div>

                        {!item.isCreditDeferred ? (
                          item.hasCompatibleAccount && item.compatibleAccountName ? (
                            <p className="text-xs text-muted-foreground">
                              {copy.compatibleAccountPrefix}{' '}
                              <span className="font-semibold text-foreground">
                                {item.compatibleAccountName}
                              </span>
                            </p>
                          ) : item.isEnabled ? (
                            <p className="text-xs font-medium text-amber-800">
                              {copy.noCompatibleAccountWarning}{' '}
                              <Link
                                href="/configuracion/cuentas"
                                className="underline hover:text-primary"
                              >
                                {UI_COPY.nav.accounts}
                              </Link>
                            </p>
                          ) : null
                        ) : (
                          <p className="text-xs text-muted-foreground">{copy.deferredNotice}</p>
                        )}
                      </div>
                    </div>

                    {!item.isCreditDeferred ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <label
                          className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm font-semibold text-foreground ${
                            readOnly ? 'cursor-not-allowed opacity-60' : 'hover:bg-muted'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={item.isEnabled}
                            disabled={readOnly}
                            aria-label={`${copy.activeLabel} ${item.defaultLabel}`}
                            onChange={(e) => updateItem(index, { isEnabled: e.target.checked })}
                            className="h-4 w-4 rounded border-input text-primary focus:ring-2 focus:ring-ring"
                          />
                          <span>{copy.activeLabel}</span>
                        </label>

                        <label
                          className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm font-semibold text-foreground ${
                            readOnly ? 'cursor-not-allowed opacity-60' : 'hover:bg-muted'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={item.requiresReference}
                            disabled={readOnly}
                            aria-label={`${copy.requiresReferenceLabel} ${item.defaultLabel}`}
                            onChange={(e) =>
                              updateItem(index, { requiresReference: e.target.checked })
                            }
                            className="h-4 w-4 rounded border-input text-primary focus:ring-2 focus:ring-ring"
                          />
                          <span>{copy.requiresReferenceLabel}</span>
                        </label>

                        {!readOnly ? (
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              disabled={isFirst}
                              aria-label={`${copy.moveUpLabel} ${item.defaultLabel}`}
                              onClick={() => moveItem(index, -1)}
                            >
                              <ArrowUp className="h-4 w-4" aria-hidden="true" />
                              <span>{copy.moveUpLabel}</span>
                            </Button>

                            <Button
                              type="button"
                              variant="outline"
                              disabled={isLast}
                              aria-label={`${copy.moveDownLabel} ${item.defaultLabel}`}
                              onClick={() => moveItem(index, 1)}
                            >
                              <ArrowDown className="h-4 w-4" aria-hidden="true" />
                              <span>{copy.moveDownLabel}</span>
                            </Button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {!item.isCreditDeferred && item.isEnabled ? (
                    <div className="mt-3 border-t border-border/60 pt-3 sm:max-w-xs">
                      <Label htmlFor={`label-override-${item.method}`} className="text-xs">
                        {copy.labelOverrideLabel}
                      </Label>
                      <Input
                        id={`label-override-${item.method}`}
                        value={item.labelOverride}
                        disabled={readOnly}
                        maxLength={40}
                        placeholder={item.defaultLabel}
                        onChange={(e) => updateItem(index, { labelOverride: e.target.value })}
                        className="mt-1"
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {!readOnly ? (
            <div className="flex justify-end pt-2">
              <Button
                type="submit"
                disabled={saveMutation.isPending || draftItems.length === 0}
                className="w-full sm:w-auto"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>{saveMutation.isPending ? copy.savingButton : copy.saveButton}</span>
              </Button>
            </div>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
