'use client';

import { DOCUMENT_TYPE_LABELS, UI_COPY, VOUCHER_TYPE_LABELS } from '@gestion-comercial/copy';
import {
  buildInstallmentSchedule,
  businessDate,
  type CounterpartyDocumentType,
  evaluateBankingLaw,
  evaluateUnidentifiedBoleta,
  type InstallmentScheduleItem,
  isValidCounterpartyDocument,
  type LegalThresholdRuleInput,
  Money,
} from '@gestion-comercial/domain';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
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
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Plus,
  ReceiptText,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  type CollectSaleResult,
  type Counterparty,
  type CreditSaleResult,
  collectSaleItem,
  createCreditSaleItem,
  fetchPaymentMethodsConfig,
  type MeResponse,
  type PaymentMethodConfigItem,
} from '../../lib/api';
import { CounterpartySelector } from '../counterparties/counterparty-selector';
import { PaymentMethodIcon } from './payment-method-icon';

type InlineCustomerDraft = {
  documentType: Exclude<CounterpartyDocumentType, '0'>;
  documentNumber: string;
  legalName: string;
};

function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `collect-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatPen(amount: string): string {
  const num = Number.parseFloat(amount);
  if (!Number.isFinite(num)) return `S/ ${amount}`;
  return `S/ ${num.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function CollectSaleFlow({ me }: { me: MeResponse }) {
  const copy = UI_COPY.collect;
  const queryClient = useQueryClient();
  const isReadOnly = me.role === 'accountant';

  const amountInputRef = useRef<HTMLInputElement | null>(null);
  const referenceInputRef = useRef<HTMLInputElement | null>(null);
  const methodButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey());
  const [amountInput, setAmountInput] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<Counterparty | null>(null);
  const [inlineCustomer, setInlineCustomer] = useState<InlineCustomerDraft | null>(null);

  const [customerPanelMode, setCustomerPanelMode] = useState<'closed' | 'search' | 'create'>(
    'closed',
  );
  const [newDocType, setNewDocType] = useState<Exclude<CounterpartyDocumentType, '0'>>('1');
  const [newDocNumber, setNewDocNumber] = useState('');
  const [newLegalName, setNewLegalName] = useState('');
  const [newCustomerError, setNewCustomerError] = useState<string | null>(null);

  const [selectedMethodForRef, setSelectedMethodForRef] = useState<PaymentMethodConfigItem | null>(
    null,
  );
  const [referenceNumber, setReferenceNumber] = useState('');
  const [lastAttemptMethod, setLastAttemptMethod] = useState<PaymentMethodConfigItem | null>(null);

  const [whyDialog, setWhyDialog] = useState<'banking' | 'boleta' | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [completedResult, setCompletedResult] = useState<CollectSaleResult | null>(null);
  const [completedCreditResult, setCompletedCreditResult] = useState<CreditSaleResult | null>(null);
  const [showCreditSchedule, setShowCreditSchedule] = useState(false);
  const [creditCount, setCreditCount] = useState(2);
  const [creditFirstDueDate, setCreditFirstDueDate] = useState(() => businessDate());
  const [creditIntervalDays, setCreditIntervalDays] = useState(15);
  const [creditRows, setCreditRows] = useState<InstallmentScheduleItem[]>([]);

  const configQuery = useQuery({
    queryKey: ['config', 'payment-methods'],
    queryFn: fetchPaymentMethodsConfig,
    enabled: !isReadOnly,
  });

  useEffect(() => {
    if (!isReadOnly && configQuery.data && !completedResult && !completedCreditResult) {
      amountInputRef.current?.focus();
    }
  }, [isReadOnly, configQuery.data, completedResult, completedCreditResult]);

  useEffect(() => {
    if (selectedMethodForRef) {
      referenceInputRef.current?.focus();
    }
  }, [selectedMethodForRef]);

  const parsedPositiveAmount = useMemo(() => {
    const trimmed = amountInput.trim();
    if (!trimmed) return null;
    try {
      const m = Money.fromString(trimmed);
      return m.isPositive() ? m.toFixed() : null;
    } catch {
      return null;
    }
  }, [amountInput]);

  const thresholdsList = useMemo<LegalThresholdRuleInput[]>(() => {
    const t = configQuery.data?.thresholds;
    if (!t) return [];
    const list: LegalThresholdRuleInput[] = [];
    for (const item of [t.bankingLawPen, t.bankingLawUsd, t.unidentifiedBoletaPen]) {
      if (item) {
        list.push({
          kind: item.kind,
          amount: item.amount,
          currency: item.currency,
          validFrom: item.validFrom,
          validTo: item.validTo,
          legalReference: item.legalReference,
        });
      }
    }
    return list;
  }, [configQuery.data]);

  const bankingEval = useMemo(() => {
    if (!parsedPositiveAmount) {
      return {
        requiresBankingMethod: false,
        thresholdAmount: configQuery.data?.thresholds.bankingLawPen?.amount ?? '2000.00',
        currency: 'PEN' as const,
        legalReference: configQuery.data?.thresholds.bankingLawPen?.legalReference ?? null,
        isMethodAllowed: true,
      };
    }
    return evaluateBankingLaw({
      amount: parsedPositiveAmount,
      currency: 'PEN',
      thresholds: thresholdsList,
    });
  }, [parsedPositiveAmount, thresholdsList, configQuery.data]);

  const activeCustomerDocType: CounterpartyDocumentType =
    selectedCustomer?.documentType ?? inlineCustomer?.documentType ?? '0';

  const boletaEval = useMemo(() => {
    if (!parsedPositiveAmount) {
      return {
        requiresCustomerIdentification: false,
        thresholdAmount: configQuery.data?.thresholds.unidentifiedBoletaPen?.amount ?? '700.00',
        legalReference: configQuery.data?.thresholds.unidentifiedBoletaPen?.legalReference ?? null,
        isAllowed: true,
      };
    }
    return evaluateUnidentifiedBoleta({
      amountPen: parsedPositiveAmount,
      documentType: activeCustomerDocType,
      thresholds: thresholdsList,
    });
  }, [parsedPositiveAmount, activeCustomerDocType, thresholdsList, configQuery.data]);

  const enabledMethods = useMemo(() => {
    const items = configQuery.data?.items ?? [];
    return items
      .filter((item) => item.isEnabled && !item.isCreditDeferred)
      .sort((a, b) => a.displayOrder - b.displayOrder);
  }, [configQuery.data]);

  const hasCustomerSelected = selectedCustomer !== null || inlineCustomer !== null;
  const needsCustomerIdentification =
    boletaEval.requiresCustomerIdentification && activeCustomerDocType === '0';

  const collectMutation = useMutation({
    mutationFn: (vars: { methodItem: PaymentMethodConfigItem; refNumber?: string | null }) =>
      collectSaleItem(idempotencyKey, {
        amount: parsedPositiveAmount ?? amountInput.trim(),
        currency: 'PEN',
        includesIgv: true,
        method: vars.methodItem.method,
        referenceNumber: vars.refNumber?.trim() || null,
        counterpartyId: selectedCustomer?.id ?? null,
        customer: !selectedCustomer && inlineCustomer ? inlineCustomer : null,
      }),
    onSuccess: async (result) => {
      setValidationError(null);
      setNetworkError(null);
      setCompletedResult(result);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['seller', 'today'] }),
        queryClient.invalidateQueries({ queryKey: ['sales'] }),
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['ledger'] }),
        queryClient.invalidateQueries({ queryKey: ['config', 'voucher-series'] }),
      ]);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        setNetworkError(null);
        setValidationError(err.message);
      } else {
        setValidationError(null);
        setNetworkError(copy.networkErrorMessage);
      }
    },
  });

  const creditMutation = useMutation({
    mutationFn: () =>
      createCreditSaleItem({
        amount: parsedPositiveAmount ?? amountInput.trim(),
        currency: 'PEN',
        includesIgv: true,
        counterpartyId: selectedCustomer?.id ?? null,
        customer: !selectedCustomer && inlineCustomer ? inlineCustomer : null,
        installments: creditRows.map((row) => ({
          dueDate: row.dueDate,
          amount: Money.fromString(row.amount.trim()).toFixed(),
        })),
      }),
    onSuccess: async (result) => {
      setValidationError(null);
      setNetworkError(null);
      setCompletedCreditResult(result);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['obligations'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
        queryClient.invalidateQueries({ queryKey: ['seller', 'today'] }),
        queryClient.invalidateQueries({ queryKey: ['sales'] }),
        queryClient.invalidateQueries({ queryKey: ['config', 'voucher-series'] }),
      ]);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        setNetworkError(null);
        setValidationError(err.message);
      } else {
        setValidationError(null);
        setNetworkError(copy.networkErrorMessage);
      }
    },
  });

  function rebuildCreditSchedule(
    total: string,
    count: number,
    firstDue: string,
    intervalDays: number,
  ) {
    try {
      const next = buildInstallmentSchedule({
        total,
        count,
        firstDueDate: firstDue,
        intervalDays,
      });
      setCreditRows(next);
      setValidationError(null);
    } catch (err) {
      setValidationError(
        err instanceof Error ? err.message : 'No pudimos calcular el cronograma de cuotas.',
      );
    }
  }

  function handleOpenFiado() {
    setValidationError(null);
    setNetworkError(null);
    setSelectedMethodForRef(null);

    if (!parsedPositiveAmount) {
      setValidationError('Ingresa un total mayor a cero.');
      amountInputRef.current?.focus();
      return;
    }

    if (!hasCustomerSelected) {
      setValidationError(UI_COPY.credit.requiresCustomerHint);
      return;
    }

    setShowCreditSchedule(true);
    rebuildCreditSchedule(
      parsedPositiveAmount,
      creditCount,
      creditFirstDueDate,
      creditIntervalDays,
    );
  }

  function handleSubmitFiado(event: React.FormEvent) {
    event.preventDefault();
    setValidationError(null);
    setNetworkError(null);

    if (!parsedPositiveAmount || !hasCustomerSelected) {
      return;
    }

    let sum = Money.zero();
    for (let i = 0; i < creditRows.length; i += 1) {
      const row = creditRows[i];
      if (!row) continue;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.dueDate)) {
        setValidationError(`La cuota #${i + 1} no tiene una fecha válida.`);
        return;
      }
      try {
        const m = Money.fromString(row.amount.trim());
        if (!m.isPositive()) {
          setValidationError(`El monto de la cuota #${i + 1} debe ser mayor a cero.`);
          return;
        }
        sum = sum.add(m);
      } catch {
        setValidationError(`El monto de la cuota #${i + 1} no es válido.`);
        return;
      }
    }

    if (!sum.equals(Money.fromString(parsedPositiveAmount))) {
      setValidationError(
        `${UI_COPY.credit.sumMismatchPrefix} (${formatPen(parsedPositiveAmount)}).`,
      );
      return;
    }

    creditMutation.mutate();
  }

  function isMethodAvailable(item: PaymentMethodConfigItem): boolean {
    if (!item.hasCompatibleAccount) return false;
    if (bankingEval.requiresBankingMethod && !item.isBankingLawCompliant) return false;
    return true;
  }

  function submitWithMethod(item: PaymentMethodConfigItem, refOverride?: string) {
    setValidationError(null);
    setNetworkError(null);

    if (!parsedPositiveAmount) {
      setValidationError('Ingresa un total mayor a cero.');
      amountInputRef.current?.focus();
      return;
    }

    if (needsCustomerIdentification) {
      setValidationError(
        `${copy.unidentifiedPrefix} ${formatPen(boletaEval.thresholdAmount)} ${copy.unidentifiedSuffix}`,
      );
      if (customerPanelMode === 'closed') {
        setCustomerPanelMode('search');
      }
      return;
    }

    if (!isMethodAvailable(item)) {
      return;
    }

    const effectiveRef = (refOverride ?? referenceNumber).trim();
    if (item.requiresReference && !effectiveRef) {
      setSelectedMethodForRef(item);
      setLastAttemptMethod(item);
      return;
    }

    setLastAttemptMethod(item);
    collectMutation.mutate({
      methodItem: item,
      refNumber: item.requiresReference ? effectiveRef : null,
    });
  }

  function handleAmountKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return;
    event.preventDefault();

    if (!parsedPositiveAmount) {
      setValidationError('Ingresa un total mayor a cero.');
      return;
    }

    if (needsCustomerIdentification) {
      setValidationError(
        `${copy.unidentifiedPrefix} ${formatPen(boletaEval.thresholdAmount)} ${copy.unidentifiedSuffix}`,
      );
      setCustomerPanelMode('search');
      return;
    }

    const firstAvailable = enabledMethods.find((item) => isMethodAvailable(item));
    if (firstAvailable) {
      methodButtonRefs.current[firstAvailable.method]?.focus();
    }
  }

  function handleMethodButtonKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (
      event.key !== 'ArrowRight' &&
      event.key !== 'ArrowDown' &&
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowUp'
    ) {
      return;
    }
    const available = enabledMethods.filter(isMethodAvailable);
    const currentItem = enabledMethods[index];
    if (!currentItem || available.length === 0) return;

    const curPos = available.findIndex((item) => item.method === currentItem.method);
    if (curPos === -1) return;

    event.preventDefault();
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
    const nextIdx = (curPos + step + available.length) % available.length;
    const nextItem = available[nextIdx];
    if (nextItem) {
      methodButtonRefs.current[nextItem.method]?.focus();
    }
  }

  function handleSaveInlineCustomer(event: React.FormEvent) {
    event.preventDefault();
    setNewCustomerError(null);
    const trimmedDoc = newDocNumber.trim();
    const trimmedName = newLegalName.trim();

    if (!isValidCounterpartyDocument(newDocType, trimmedDoc)) {
      setNewCustomerError(
        newDocType === '6'
          ? UI_COPY.documentValidation.rucInvalid
          : newDocType === '1'
            ? UI_COPY.documentValidation.dniInvalid
            : UI_COPY.documentValidation.otherInvalid,
      );
      return;
    }
    if (trimmedName.length < 2) {
      setNewCustomerError('Ingresa el nombre o razón social del cliente.');
      return;
    }

    setSelectedCustomer(null);
    setInlineCustomer({
      documentType: newDocType,
      documentNumber: trimmedDoc,
      legalName: trimmedName,
    });
    setCustomerPanelMode('closed');
    setValidationError(null);
  }

  function handleResetForNewSale() {
    setCompletedResult(null);
    setCompletedCreditResult(null);
    setShowCreditSchedule(false);
    setCreditRows([]);
    setCreditCount(2);
    setAmountInput('');
    setSelectedCustomer(null);
    setInlineCustomer(null);
    setCustomerPanelMode('closed');
    setSelectedMethodForRef(null);
    setReferenceNumber('');
    setLastAttemptMethod(null);
    setValidationError(null);
    setNetworkError(null);
    setIdempotencyKey(createIdempotencyKey());
    setTimeout(() => {
      amountInputRef.current?.focus();
    }, 0);
  }

  if (isReadOnly) {
    return (
      <Card className="mx-auto max-w-xl space-y-4">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-destructive" aria-hidden="true" />
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-foreground">{copy.readOnlyCannotCollectTitle}</h1>
            <p className="text-sm text-muted-foreground">{copy.readOnlyCannotCollectDescription}</p>
          </div>
        </div>
        <Link
          href="/ventas"
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
        >
          {UI_COPY.sales.backToListButton}
        </Link>
      </Card>
    );
  }

  if (configQuery.isLoading) {
    return (
      <Card className="mx-auto max-w-xl" aria-busy="true">
        <div className="space-y-4 py-4">
          <div className="h-7 w-40 animate-pulse rounded bg-muted" />
          <div className="h-14 w-full animate-pulse rounded bg-muted" />
          <div className="grid grid-cols-2 gap-3">
            <div className="h-14 animate-pulse rounded bg-muted" />
            <div className="h-14 animate-pulse rounded bg-muted" />
          </div>
        </div>
      </Card>
    );
  }

  if (configQuery.error || !configQuery.data) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <Alert tone="error">
          {configQuery.error instanceof Error
            ? configQuery.error.message
            : 'No pudimos preparar el cobro.'}
        </Alert>
        <Button type="button" variant="outline" onClick={() => configQuery.refetch()}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>{UI_COPY.home.retryButton}</span>
        </Button>
      </div>
    );
  }

  const setup = configQuery.data.setupStatus;
  if (!setup.hasActiveCashBox || !setup.hasActiveBoletaSeries) {
    const isAdmin = me.role === 'admin';
    return (
      <Card data-testid="collect-missing-setup" className="mx-auto max-w-xl space-y-4">
        <h1 className="text-xl font-bold text-foreground">{copy.missingSetupTitle}</h1>
        {!setup.hasActiveCashBox ? (
          <Alert tone="warning">{copy.missingCashBoxMessage}</Alert>
        ) : null}
        {!setup.hasActiveBoletaSeries ? (
          <Alert tone="warning">{copy.missingSeriesMessage}</Alert>
        ) : null}
        {isAdmin ? (
          <div className="flex flex-wrap gap-3">
            {!setup.hasActiveCashBox ? (
              <Link
                href="/configuracion/cuentas"
                data-testid="missing-cash-box-cta"
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-xs hover:bg-primary/90"
              >
                <span>{copy.goToAccountsButton}</span>
              </Link>
            ) : null}
            {!setup.hasActiveBoletaSeries ? (
              <Link
                href="/configuracion/comprobantes"
                data-testid="missing-series-cta"
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted"
              >
                <span>{copy.goToVouchersButton}</span>
              </Link>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{copy.askAdminMessage}</p>
        )}
      </Card>
    );
  }

  if (completedCreditResult) {
    const viewVoucherLabel =
      completedCreditResult.sale.voucherType === '01'
        ? copy.viewFacturaButton
        : copy.viewBoletaButton;

    return (
      <Card
        data-testid="collect-credit-success-card"
        className="mx-auto max-w-xl space-y-6 border-emerald-300 bg-card p-6"
      >
        <div className="flex items-start gap-3">
          <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <CalendarClock className="h-7 w-7" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {UI_COPY.credit.successTitlePrefix}{' '}
              <span className="font-mono tabular-nums">
                {formatPen(completedCreditResult.sale.total)}
              </span>
            </h1>
            <p className="text-sm text-muted-foreground">
              {VOUCHER_TYPE_LABELS[completedCreditResult.sale.voucherType]}{' '}
              <span className="font-mono font-semibold text-foreground tabular-nums">
                {completedCreditResult.sale.voucherNumber}
              </span>{' '}
              · {completedCreditResult.obligations.length}{' '}
              {completedCreditResult.obligations.length === 1 ? 'cuota' : 'cuotas'} ·{' '}
              {UI_COPY.credit.successSubtitleSuffix}
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <Link
            href="/por-cobrar"
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-primary bg-primary px-4 py-3 text-center text-sm font-semibold text-primary-foreground shadow-xs hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <CalendarClock className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{UI_COPY.credit.goToReceivablesButton}</span>
          </Link>

          <Link
            href={`/ventas/${completedCreditResult.sale.id}`}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-center text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ReceiptText className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{viewVoucherLabel}</span>
          </Link>

          <Button
            type="button"
            variant="outline"
            onClick={handleResetForNewSale}
            className="min-h-12 rounded-xl text-sm font-semibold"
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{copy.newSaleButton}</span>
          </Button>
        </div>
      </Card>
    );
  }

  if (completedResult) {
    const viewVoucherLabel =
      completedResult.sale.voucherType === '01' ? copy.viewFacturaButton : copy.viewBoletaButton;

    return (
      <Card
        data-testid="collect-success-card"
        className="mx-auto max-w-xl space-y-6 border-emerald-300 bg-card p-6"
      >
        <div className="flex items-start gap-3">
          <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {copy.successPrefix}{' '}
              <span className="font-mono tabular-nums">
                {formatPen(completedResult.payment.amount)}
              </span>{' '}
              {copy.successConnector} {completedResult.payment.methodLabel}
            </h1>
            <p className="text-sm text-muted-foreground">
              {VOUCHER_TYPE_LABELS[completedResult.sale.voucherType]}{' '}
              <span className="font-mono font-semibold text-foreground tabular-nums">
                {completedResult.sale.voucherNumber}
              </span>
              {completedResult.payment.referenceNumber
                ? ` · Op. ${completedResult.payment.referenceNumber}`
                : ''}
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Link
            href={`/ventas/${completedResult.sale.id}`}
            className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-base font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ReceiptText className="h-5 w-5" aria-hidden="true" />
            <span>{viewVoucherLabel}</span>
          </Link>

          <Button
            type="button"
            onClick={handleResetForNewSale}
            className="min-h-12 rounded-xl text-base font-semibold"
          >
            <Plus className="h-5 w-5" aria-hidden="true" />
            <span>{copy.newSaleButton}</span>
          </Button>
        </div>
      </Card>
    );
  }

  const effectiveCustomerLabel = selectedCustomer
    ? `${selectedCustomer.legalName} (${DOCUMENT_TYPE_LABELS[selectedCustomer.documentType]} ${selectedCustomer.documentNumber})`
    : inlineCustomer
      ? `${inlineCustomer.legalName} (${DOCUMENT_TYPE_LABELS[inlineCustomer.documentType]} ${inlineCustomer.documentNumber})`
      : copy.unidentifiedCustomerLabel;

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div className="space-y-0.5">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{copy.title}</h1>
        <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
      </div>

      <Card className="p-4 sm:p-6">
        <CardContent className="space-y-5 p-0">
          {/* Paso 2a: Total */}
          <div className="space-y-1.5">
            <Label htmlFor="collect-total" className="text-base font-bold">
              {copy.totalLabel} (S/)
            </Label>
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 font-mono text-xl font-bold text-muted-foreground">
                S/
              </span>
              <Input
                ref={amountInputRef}
                id="collect-total"
                inputMode="decimal"
                autoFocus
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setValidationError(null);
                  setNetworkError(null);
                }}
                onKeyDown={handleAmountKeyDown}
                placeholder={copy.totalPlaceholder}
                className="h-14 pl-11 font-mono text-2xl font-bold tabular-nums sm:text-3xl"
              />
            </div>
          </div>

          {/* Paso 2b: Cliente (Sin identificar por defecto bajo umbral) */}
          <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {copy.customerLabel}
                </p>
                <p
                  data-testid="collect-customer-summary"
                  className="truncate text-sm font-bold text-foreground"
                >
                  {effectiveCustomerLabel}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeCustomerDocType === '6' ? (
                  <Badge variant="info">Factura</Badge>
                ) : (
                  <Badge variant="neutral">Boleta</Badge>
                )}

                {hasCustomerSelected && !boletaEval.requiresCustomerIdentification ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setSelectedCustomer(null);
                      setInlineCustomer(null);
                      setShowCreditSchedule(false);
                      setCustomerPanelMode('closed');
                    }}
                  >
                    <span>{copy.useUnidentifiedButton}</span>
                  </Button>
                ) : null}

                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    setCustomerPanelMode((prev) => (prev === 'search' ? 'closed' : 'search'))
                  }
                >
                  <UserCheck className="h-4 w-4" aria-hidden="true" />
                  <span>{copy.changeCustomerButton}</span>
                </Button>
              </div>
            </div>

            {needsCustomerIdentification ? (
              <div
                data-testid="unidentified-boleta-prevention"
                className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <span className="flex-1">
                  {copy.unidentifiedPrefix} {formatPen(boletaEval.thresholdAmount)}{' '}
                  {copy.unidentifiedSuffix}
                </span>
                <button
                  type="button"
                  data-testid="boleta-why-link"
                  onClick={() => setWhyDialog('boleta')}
                  className="min-h-11 cursor-pointer rounded px-2 text-sm font-bold text-primary underline hover:text-primary/80 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {copy.whyLinkLabel}
                </button>
              </div>
            ) : null}

            {customerPanelMode !== 'closed' ? (
              <div className="space-y-3 border-t border-border pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant={customerPanelMode === 'search' ? 'default' : 'outline'}
                    onClick={() => setCustomerPanelMode('search')}
                  >
                    <span>{copy.changeCustomerButton}</span>
                  </Button>
                  <Button
                    type="button"
                    variant={customerPanelMode === 'create' ? 'default' : 'outline'}
                    onClick={() => setCustomerPanelMode('create')}
                  >
                    <UserPlus className="h-4 w-4" aria-hidden="true" />
                    <span>{copy.newCustomerButton}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setCustomerPanelMode('closed')}
                  >
                    <span>{copy.cancelCustomerEditButton}</span>
                  </Button>
                </div>

                {customerPanelMode === 'search' ? (
                  <CounterpartySelector
                    kind="customer"
                    selected={selectedCustomer}
                    onSelect={(item) => {
                      setSelectedCustomer(item);
                      setInlineCustomer(null);
                      setValidationError(null);
                      if (item) {
                        setCustomerPanelMode('closed');
                      }
                    }}
                  />
                ) : (
                  <form onSubmit={handleSaveInlineCustomer} className="grid gap-3 sm:grid-cols-2">
                    {newCustomerError ? (
                      <div className="sm:col-span-2">
                        <Alert tone="error">{newCustomerError}</Alert>
                      </div>
                    ) : null}

                    <div className="space-y-1">
                      <Label htmlFor="inline-customer-doc-type">
                        {UI_COPY.directoryShared.documentTypeLabel}
                      </Label>
                      <Select
                        id="inline-customer-doc-type"
                        value={newDocType}
                        onChange={(e) =>
                          setNewDocType(e.target.value as Exclude<CounterpartyDocumentType, '0'>)
                        }
                      >
                        <option value="1">DNI</option>
                        <option value="6">RUC</option>
                        <option value="4">Carné de extranjería</option>
                        <option value="7">Pasaporte</option>
                      </Select>
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="inline-customer-doc-number">
                        {UI_COPY.directoryShared.documentNumberLabel}
                      </Label>
                      <Input
                        id="inline-customer-doc-number"
                        value={newDocNumber}
                        onChange={(e) => setNewDocNumber(e.target.value)}
                        placeholder={
                          newDocType === '6'
                            ? UI_COPY.directoryShared.documentNumberPlaceholderRuc
                            : UI_COPY.directoryShared.documentNumberPlaceholderDni
                        }
                        required
                      />
                    </div>

                    <div className="space-y-1 sm:col-span-2">
                      <Label htmlFor="inline-customer-legal-name">
                        {UI_COPY.directoryShared.legalNameLabel}
                      </Label>
                      <Input
                        id="inline-customer-legal-name"
                        value={newLegalName}
                        onChange={(e) => setNewLegalName(e.target.value)}
                        placeholder={UI_COPY.directoryShared.legalNamePlaceholder}
                        required
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <Button type="submit" className="w-full sm:w-auto">
                        <span>{copy.inlineCustomerSaveLabel}</span>
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            ) : null}
          </div>

          {/* Errores recuperables */}
          {networkError ? (
            <Alert tone="error" data-testid="collect-network-error">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <span>{networkError}</span>
                {lastAttemptMethod ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={collectMutation.isPending}
                    onClick={() => submitWithMethod(lastAttemptMethod)}
                    className="shrink-0 bg-card"
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    <span>{copy.retryButton}</span>
                  </Button>
                ) : null}
              </div>
            </Alert>
          ) : null}

          {validationError ? <Alert tone="error">{validationError}</Alert> : null}

          {/* Paso 3: ¿Cómo pagó? */}
          <div className="space-y-2.5">
            <p className="text-base font-bold text-foreground">{copy.methodQuestion}</p>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {enabledMethods.map((item, idx) => {
                const blockedByBanking =
                  bankingEval.requiresBankingMethod && !item.isBankingLawCompliant;
                const missingAccount = !item.hasCompatibleAccount;
                const isDisabled = blockedByBanking || missingAccount || collectMutation.isPending;
                const isSelectedForRef = selectedMethodForRef?.method === item.method;

                return (
                  <button
                    key={item.method}
                    ref={(el) => {
                      methodButtonRefs.current[item.method] = el;
                    }}
                    type="button"
                    data-testid={`collect-method-${item.method}`}
                    disabled={isDisabled}
                    onClick={() => submitWithMethod(item)}
                    onKeyDown={(e) => handleMethodButtonKeyDown(e, idx)}
                    className={`flex min-h-14 min-w-11 flex-col items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-center text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                      isDisabled
                        ? 'cursor-not-allowed border-border bg-muted text-muted-foreground opacity-60'
                        : isSelectedForRef
                          ? 'cursor-pointer border-primary bg-primary text-primary-foreground shadow-sm'
                          : 'cursor-pointer border-border bg-card text-foreground shadow-xs hover:border-primary hover:bg-primary/5'
                    }`}
                  >
                    <PaymentMethodIcon method={item.method} className="h-5 w-5 shrink-0" />
                    <span>{item.effectiveLabel}</span>
                  </button>
                );
              })}

              {/* Botón Fiado (013): habilitado cuando hay cliente identificado */}
              <button
                type="button"
                data-testid="collect-method-013"
                disabled={
                  !hasCustomerSelected || collectMutation.isPending || creditMutation.isPending
                }
                onClick={handleOpenFiado}
                className={`flex min-h-14 min-w-11 flex-col items-center justify-center gap-1.5 rounded-xl border px-3 py-3 text-center text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                  !hasCustomerSelected || collectMutation.isPending || creditMutation.isPending
                    ? 'cursor-not-allowed border-border bg-muted text-muted-foreground opacity-60'
                    : showCreditSchedule
                      ? 'cursor-pointer border-primary bg-primary text-primary-foreground shadow-sm'
                      : 'cursor-pointer border-border bg-card text-foreground shadow-xs hover:border-primary hover:bg-primary/5'
                }`}
              >
                <PaymentMethodIcon method="013" className="h-5 w-5 shrink-0" />
                <span>{UI_COPY.credit.buttonLabel}</span>
              </button>
            </div>

            {!hasCustomerSelected ? (
              <div
                data-testid="fiado-unidentified-hint"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-800"
              >
                <span>{UI_COPY.credit.requiresCustomerHint}</span>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCustomerPanelMode('search')}
                  className="min-h-11 shrink-0"
                >
                  <span>{UI_COPY.credit.selectCustomerAction}</span>
                </Button>
              </div>
            ) : null}

            {/* Cronograma de cuotas al Fiado */}
            {showCreditSchedule && hasCustomerSelected && parsedPositiveAmount ? (
              <form
                onSubmit={handleSubmitFiado}
                data-testid="fiado-schedule-panel"
                className="space-y-4 rounded-xl border border-primary/40 bg-primary/5 p-4"
              >
                <div className="space-y-1">
                  <p className="text-base font-bold text-slate-900">
                    {UI_COPY.credit.scheduleTitle}
                  </p>
                  <p className="text-xs text-slate-700">{UI_COPY.credit.scheduleSubtitle}</p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="credit-installments-count">
                    {UI_COPY.credit.installmentsCountLabel}
                  </Label>
                  <div className="flex flex-wrap items-center gap-2">
                    {[1, 2, 3, 4].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        data-testid={`credit-preset-${preset}`}
                        onClick={() => {
                          setCreditCount(preset);
                          rebuildCreditSchedule(
                            parsedPositiveAmount,
                            preset,
                            creditFirstDueDate,
                            creditIntervalDays,
                          );
                        }}
                        className={`min-h-11 min-w-11 cursor-pointer rounded-lg border px-3 py-2 text-sm font-semibold ${
                          creditCount === preset
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-card text-foreground hover:bg-muted'
                        }`}
                      >
                        {preset} {preset === 1 ? 'cuota' : 'cuotas'}
                      </button>
                    ))}
                    <Input
                      id="credit-installments-count"
                      type="number"
                      min={1}
                      max={60}
                      value={creditCount}
                      onChange={(e) => {
                        const n = Math.max(1, Math.min(60, Number(e.target.value) || 1));
                        setCreditCount(n);
                        rebuildCreditSchedule(
                          parsedPositiveAmount,
                          n,
                          creditFirstDueDate,
                          creditIntervalDays,
                        );
                      }}
                      className="h-11 w-20 text-center font-mono"
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="credit-first-due-date">
                      {UI_COPY.credit.firstDueDateLabel}
                    </Label>
                    <Input
                      id="credit-first-due-date"
                      type="date"
                      value={creditFirstDueDate}
                      onChange={(e) => {
                        const nextDate = e.target.value;
                        setCreditFirstDueDate(nextDate);
                        if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
                          rebuildCreditSchedule(
                            parsedPositiveAmount,
                            creditCount,
                            nextDate,
                            creditIntervalDays,
                          );
                        }
                      }}
                      className="min-h-11"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="credit-interval-days">{UI_COPY.credit.intervalDaysLabel}</Label>
                    <Input
                      id="credit-interval-days"
                      type="number"
                      min={0}
                      max={365}
                      value={creditIntervalDays}
                      onChange={(e) => {
                        const nextInterval = Math.max(
                          0,
                          Math.min(365, Number(e.target.value) || 0),
                        );
                        setCreditIntervalDays(nextInterval);
                        rebuildCreditSchedule(
                          parsedPositiveAmount,
                          creditCount,
                          creditFirstDueDate,
                          nextInterval,
                        );
                      }}
                      className="min-h-11 font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  {creditRows.map((row, idx) => (
                    <div
                      key={row.installmentNumber}
                      className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-white p-2.5 sm:grid-cols-12 sm:items-center"
                      data-testid={`credit-installment-row-${idx}`}
                    >
                      <span className="text-sm font-bold text-slate-900 sm:col-span-3">
                        {UI_COPY.credit.installmentPrefix} {row.installmentNumber}
                      </span>
                      <div className="sm:col-span-5">
                        <Input
                          type="date"
                          aria-label={`${UI_COPY.credit.installmentPrefix} ${row.installmentNumber} ${UI_COPY.credit.dueDateColumnLabel}`}
                          value={row.dueDate}
                          onChange={(e) =>
                            setCreditRows((prev) =>
                              prev.map((item, rowIdx) =>
                                rowIdx === idx ? { ...item, dueDate: e.target.value } : item,
                              ),
                            )
                          }
                          className="min-h-11"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <Input
                          inputMode="decimal"
                          aria-label={`${UI_COPY.credit.installmentPrefix} ${row.installmentNumber} ${UI_COPY.credit.amountColumnLabel}`}
                          value={row.amount}
                          onChange={(e) =>
                            setCreditRows((prev) =>
                              prev.map((item, rowIdx) =>
                                rowIdx === idx ? { ...item, amount: e.target.value } : item,
                              ),
                            )
                          }
                          className="min-h-11 text-right font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-semibold text-slate-700">
                    {UI_COPY.credit.noCashNotice}
                  </span>
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {UI_COPY.credit.installmentsSumLabel}:{' '}
                    {formatPen(
                      creditRows
                        .reduce((acc, row) => {
                          try {
                            const m = Money.fromString(row.amount.trim());
                            return m.isPositive() ? acc.add(m) : acc;
                          } catch {
                            return acc;
                          }
                        }, Money.zero())
                        .toFixed(),
                    )}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowCreditSchedule(false)}
                    className="min-h-11"
                  >
                    {UI_COPY.credit.cancelButton}
                  </Button>
                  <Button
                    type="submit"
                    data-testid="credit-confirm-button"
                    disabled={creditMutation.isPending}
                    className="min-h-12 text-base font-bold"
                  >
                    {creditMutation.isPending
                      ? UI_COPY.credit.submittingButton
                      : UI_COPY.credit.confirmButton}
                  </Button>
                </div>
              </form>
            ) : null}

            {/* Prevención accesible de bancarización (fuera del botón deshabilitado para foco teclado) */}
            {bankingEval.requiresBankingMethod ? (
              <div
                data-testid="banking-law-prevention"
                className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <span className="flex-1">
                  {copy.bankingLawPrefix} {formatPen(bankingEval.thresholdAmount)}{' '}
                  {copy.bankingLawSuffix}
                </span>
                <button
                  type="button"
                  data-testid="banking-law-why-link"
                  onClick={() => setWhyDialog('banking')}
                  className="min-h-11 cursor-pointer rounded px-2 text-sm font-bold text-primary underline hover:text-primary/80 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {copy.whyLinkLabel}
                </button>
              </div>
            ) : null}

            {/* Ingreso de número de operación cuando requires_reference = true */}
            {selectedMethodForRef ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitWithMethod(selectedMethodForRef, referenceNumber);
                }}
                className="space-y-3 rounded-xl border border-primary/40 bg-primary/5 p-3.5"
              >
                <div className="space-y-1.5">
                  <Label htmlFor="collect-reference">
                    {copy.referenceLabel} ({selectedMethodForRef.effectiveLabel})
                  </Label>
                  <Input
                    ref={referenceInputRef}
                    id="collect-reference"
                    value={referenceNumber}
                    onChange={(e) => {
                      setReferenceNumber(e.target.value);
                      setValidationError(null);
                    }}
                    placeholder={copy.referencePlaceholder}
                    required
                  />
                </div>

                <Button
                  type="submit"
                  disabled={collectMutation.isPending || !referenceNumber.trim()}
                  className="min-h-12 w-full text-base font-bold"
                >
                  <span>
                    {collectMutation.isPending
                      ? copy.submittingButton
                      : `${copy.confirmMethodPrefix} ${selectedMethodForRef.effectiveLabel}`}
                  </span>
                </Button>
              </form>
            ) : null}
          </div>
        </CardContent>
      </Card>

      {/* Diálogo accesible [¿Por qué?] */}
      <Dialog open={whyDialog !== null} onOpenChange={(open) => !open && setWhyDialog(null)}>
        <DialogContent className="bg-card sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {whyDialog === 'banking' ? copy.bankingLawDialogTitle : copy.unidentifiedDialogTitle}
            </DialogTitle>
            <DialogDescription>
              {whyDialog === 'banking' ? copy.bankingLawDialogBody : copy.unidentifiedDialogBody}
            </DialogDescription>
          </DialogHeader>

          <p className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            {whyDialog === 'banking'
              ? (bankingEval.legalReference ??
                'Ley N.° 28194 — Medios de pago del sistema financiero.')
              : (boletaEval.legalReference ?? 'R.S. N.° 007-99/SUNAT — Boleta con DNI o RUC.')}
          </p>

          <DialogFooter>
            <Button type="button" onClick={() => setWhyDialog(null)}>
              <span>{copy.closeDialogButton}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
