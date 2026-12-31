'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@gestion-comercial/ui-web';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, CheckCircle2, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { ApiError, completeSetupWizard, fetchSetupStatus, type MeResponse } from '../../lib/api';
import { CashBoxSetupStep } from '../config/cash-box-setup-step';
import { OrganizationProfileStep } from '../config/organization-profile-step';
import { PaymentMethodsSetupStep } from '../config/payment-methods-setup-step';
import { TeamUsersPanel } from '../config/team-users-panel';
import { VoucherSeriesSetupStep } from '../config/voucher-series-setup-step';

type WizardStepKey = 'company' | 'cashBox' | 'voucherSeries' | 'paymentMethods' | 'team';

const STEP_KEYS: WizardStepKey[] = [
  'company',
  'cashBox',
  'voucherSeries',
  'paymentMethods',
  'team',
];

const completedOrgIdsInSession = new Set<string>();

export function SetupWizardView({ me }: { me: MeResponse }) {
  const queryClient = useQueryClient();
  const copy = UI_COPY.setupWizard;
  const [currentStep, setCurrentStep] = useState(0);
  const [justCompleted, setJustCompleted] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);

  const statusQuery = useQuery({
    queryKey: ['setup', 'status'],
    queryFn: fetchSetupStatus,
  });

  const completeMutation = useMutation({
    mutationFn: completeSetupWizard,
    onSuccess: async () => {
      completedOrgIdsInSession.add(me.organizationId);
      setFinishError(null);
      setJustCompleted(true);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['me'] }),
        queryClient.invalidateQueries({ queryKey: ['setup', 'status'] }),
        queryClient.invalidateQueries({ queryKey: ['config'] }),
      ]);
    },
    onError: (err) => {
      setFinishError(
        err instanceof ApiError
          ? err.message
          : 'No pudimos finalizar la configuración. Revisa los pasos obligatorios.',
      );
    },
  });

  const setupStatus = statusQuery.data;
  const activeStepKey = STEP_KEYS[currentStep] ?? 'company';
  const activeStepCopy = copy.steps[activeStepKey];

  if (justCompleted || completedOrgIdsInSession.has(me.organizationId)) {
    return (
      <Card
        data-testid="setup-wizard-complete"
        className="mx-auto max-w-2xl space-y-6 border-emerald-300 bg-card p-6 sm:p-8"
      >
        <div className="flex items-start gap-4">
          <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
          </span>
          <div className="space-y-2">
            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              {copy.completeTitle}
            </h1>
            <p className="text-base text-muted-foreground">{copy.completeSubtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          <Link
            href="/ventas/nueva"
            data-testid="wizard-go-to-collect"
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span>{copy.goToCollectButton}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>

          <Link
            href="/configuracion"
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card px-5 py-3 text-base font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span>{copy.goToConfigButton}</span>
          </Link>
        </div>
      </Card>
    );
  }

  if (me.isSetupComplete) {
    return (
      <Card className="mx-auto max-w-2xl space-y-5 p-6">
        <div className="flex items-start gap-3">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-foreground">{copy.alreadyCompleteTitle}</h1>
            <p className="text-sm text-muted-foreground">{copy.alreadyCompleteDescription}</p>
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          <Link
            href="/ventas/nueva"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-xs hover:bg-primary/90"
          >
            <span>{copy.goToCollectButton}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <Link
            href="/configuracion"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
          >
            <span>{copy.goToConfigButton}</span>
          </Link>
        </div>
      </Card>
    );
  }

  function refreshStatus() {
    void statusQuery.refetch();
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Card className="space-y-4">
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-primary uppercase">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              <span>
                {copy.stepCounterPrefix} {currentStep + 1} {copy.stepCounterConnector}{' '}
                {STEP_KEYS.length}
              </span>
            </div>
            <Badge variant={setupStatus?.canComplete ? 'success' : 'info'}>
              {setupStatus?.canComplete ? copy.completedBadge : copy.pendingBadge}
            </Badge>
          </div>
          <CardTitle className="text-2xl font-bold tracking-tight">
            <h1>{copy.title}</h1>
          </CardTitle>
          <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
        </CardHeader>

        <CardContent>
          <nav
            aria-label="Pasos del asistente"
            className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5"
          >
            {STEP_KEYS.map((key, idx) => {
              const stepCompleted = setupStatus ? setupStatus.steps[key].completed : false;
              const isCurrent = idx === currentStep;
              const isOptional = key === 'team';

              return (
                <button
                  key={key}
                  type="button"
                  data-testid={`wizard-step-tab-${idx + 1}`}
                  onClick={() => {
                    setFinishError(null);
                    setCurrentStep(idx);
                  }}
                  className={`flex min-h-12 cursor-pointer flex-col items-start justify-between gap-1.5 rounded-xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
                    isCurrent
                      ? 'border-primary bg-primary/10 ring-1 ring-primary'
                      : 'border-border bg-card hover:bg-muted/60'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1.5">
                    <span className="font-mono text-xs font-bold text-muted-foreground">
                      {idx + 1}.
                    </span>
                    <Badge variant={stepCompleted ? 'success' : isOptional ? 'neutral' : 'warning'}>
                      {stepCompleted
                        ? copy.completedBadge
                        : isOptional
                          ? copy.optionalBadge
                          : copy.pendingBadge}
                    </Badge>
                  </div>
                  <span className="text-sm font-bold text-foreground">
                    {copy.steps[key].shortTitle}
                  </span>
                </button>
              );
            })}
          </nav>
        </CardContent>
      </Card>

      <div className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-xl font-bold tracking-tight text-foreground">
            {activeStepCopy.title}
          </h2>
          <p className="text-sm text-muted-foreground">{activeStepCopy.description}</p>
        </div>

        {activeStepKey === 'company' ? (
          <OrganizationProfileStep onSaved={refreshStatus} />
        ) : activeStepKey === 'cashBox' ? (
          <CashBoxSetupStep wizardMode onChanged={refreshStatus} />
        ) : activeStepKey === 'voucherSeries' ? (
          <VoucherSeriesSetupStep wizardMode onChanged={refreshStatus} />
        ) : activeStepKey === 'paymentMethods' ? (
          <PaymentMethodsSetupStep onSaved={refreshStatus} />
        ) : (
          <TeamUsersPanel currentUserId={me.userId} mode="wizard" onChanged={refreshStatus} />
        )}
      </div>

      {finishError ? <Alert tone="error">{finishError}</Alert> : null}

      {currentStep === STEP_KEYS.length - 1 &&
      setupStatus &&
      setupStatus.missingRequirements.length > 0 ? (
        <Alert tone="warning" className="space-y-1.5">
          <p className="font-semibold">{copy.missingRequirementsTitle}</p>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">
            {setupStatus.missingRequirements.map((req) => (
              <li key={req}>{req}</li>
            ))}
          </ul>
        </Alert>
      ) : null}

      <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <Button
          type="button"
          variant="outline"
          data-testid="wizard-prev-button"
          disabled={currentStep === 0 || completeMutation.isPending}
          onClick={() => {
            setFinishError(null);
            setCurrentStep((prev) => Math.max(0, prev - 1));
          }}
          className="min-h-11 w-full sm:w-auto"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{copy.previousButton}</span>
        </Button>

        {currentStep < STEP_KEYS.length - 1 ? (
          <Button
            type="button"
            data-testid="wizard-next-button"
            onClick={() => {
              setFinishError(null);
              refreshStatus();
              setCurrentStep((prev) => Math.min(STEP_KEYS.length - 1, prev + 1));
            }}
            className="min-h-11 w-full sm:w-auto"
          >
            <span>{copy.nextButton}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : (
          <Button
            type="button"
            data-testid="wizard-finish-button"
            disabled={completeMutation.isPending || !setupStatus?.canComplete}
            onClick={() => {
              setFinishError(null);
              completeMutation.mutate();
            }}
            className="min-h-11 w-full sm:w-auto"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>{completeMutation.isPending ? copy.finishingButton : copy.finishButton}</span>
          </Button>
        )}
      </Card>
    </div>
  );
}
