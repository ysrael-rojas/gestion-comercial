'use client';

import { DOCUMENT_TYPE_LABELS, UI_COPY } from '@gestion-comercial/copy';
import {
  COUNTERPARTY_DOCUMENT_TYPES,
  type CounterpartyDocumentType,
  SUNAT_DOCUMENT_TYPES,
} from '@gestion-comercial/domain';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Select,
} from '@gestion-comercial/ui-web';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus, ShieldAlert, Truck, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ApiError, createCounterpartyItem, type MeResponse } from '../../lib/api';
import { getDocumentPlaceholder, getLiveDocumentFeedback } from './counterparty-document-helpers';

type DirectoryMode = 'customer' | 'supplier';

export function CounterpartyCreateView({ mode, me }: { mode: DirectoryMode; me: MeResponse }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const modeCopy = mode === 'customer' ? UI_COPY.customers : UI_COPY.suppliers;
  const shared = UI_COPY.directoryShared;
  const listHref = mode === 'customer' ? '/clientes' : '/proveedores';
  const HeaderIcon = mode === 'customer' ? Users : Truck;

  const canCreate =
    me.role === 'admin' || me.role === 'cashier' || (mode === 'customer' && me.role === 'seller');
  const canMarkDualRole = me.role === 'admin' || me.role === 'cashier';

  const [documentType, setDocumentType] = useState<CounterpartyDocumentType>('6');
  const [documentNumber, setDocumentNumber] = useState('');
  const [legalName, setLegalName] = useState('');
  const [tradeName, setTradeName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [alsoOtherRole, setAlsoOtherRole] = useState(false);

  const [createMessage, setCreateMessage] = useState<{
    tone: 'success' | 'error';
    text: string;
    canUnify?: boolean;
  } | null>(null);

  function buildCreatePayload(unifyIfExists?: boolean) {
    return {
      isCustomer: mode === 'customer' ? true : canMarkDualRole && alsoOtherRole,
      isSupplier: mode === 'supplier' ? true : canMarkDualRole && alsoOtherRole,
      documentType,
      documentNumber: documentNumber.trim(),
      legalName: legalName.trim(),
      tradeName: tradeName.trim() || null,
      phone: phone.trim() || null,
      email: email.trim() || null,
      address: address.trim() || null,
      paymentTermsDays: 0,
      ...(unifyIfExists ? { unifyIfExists: true } : {}),
    };
  }

  const createMutation = useMutation({
    mutationFn: (unifyIfExists?: boolean) =>
      createCounterpartyItem(buildCreatePayload(unifyIfExists)),
    onSuccess: async (_created, unifyIfExists) => {
      await queryClient.invalidateQueries({ queryKey: ['counterparties'] });
      router.push(`${listHref}?${unifyIfExists ? 'unified=1' : 'created=1'}`);
    },
    onError: (err) => {
      const canUnify =
        canMarkDualRole &&
        err instanceof ApiError &&
        err.status === 409 &&
        err.problem?.title === 'Documento ya registrado en otro rol';
      setCreateMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'No pudimos guardar el registro.',
        canUnify,
      });
    },
  });

  function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    setCreateMessage(null);
    createMutation.mutate(false);
  }

  if (!canCreate) {
    return (
      <Card className="mx-auto max-w-xl space-y-4">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-destructive" aria-hidden="true" />
          <div className="space-y-1">
            <h1 className="text-xl font-bold text-foreground">
              {modeCopy.readOnlyCannotCreateTitle}
            </h1>
            <p className="text-sm text-muted-foreground">
              {modeCopy.readOnlyCannotCreateDescription}
            </p>
          </div>
        </div>
        <Alert tone="info">{modeCopy.readOnlyBanner}</Alert>
        <div>
          <Link
            href={listHref}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-input bg-card px-4 py-2.5 text-base font-semibold text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{modeCopy.backToListButton}</span>
          </Link>
        </div>
      </Card>
    );
  }

  const createFeedback = getLiveDocumentFeedback(documentType, documentNumber);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-3 border-b border-border pb-4">
        <div>
          <Link
            href={listHref}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{modeCopy.backToListButton}</span>
          </Link>
        </div>

        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <HeaderIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {modeCopy.newTitle}
            </h1>
            <p className="text-sm text-muted-foreground">{modeCopy.newSubtitle}</p>
          </div>
        </div>
      </div>

      <Card className="space-y-4">
        <CardHeader>
          <CardTitle className="text-lg">
            <h2>{modeCopy.newTitle}</h2>
          </CardTitle>
        </CardHeader>

        <CardContent className="space-y-4">
          {createMessage ? (
            <div className="space-y-2">
              <Alert tone={createMessage.tone}>{createMessage.text}</Alert>
              {createMessage.canUnify ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => createMutation.mutate(true)}
                  disabled={createMutation.isPending}
                  className="w-full sm:w-auto"
                >
                  {modeCopy.unifyButton}
                </Button>
              ) : null}
            </div>
          ) : null}

          <form onSubmit={handleCreateSubmit} className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cp-doc-type">{shared.documentTypeLabel}</Label>
              <Select
                id="cp-doc-type"
                value={documentType}
                onChange={(e) => setDocumentType(e.target.value as CounterpartyDocumentType)}
              >
                {COUNTERPARTY_DOCUMENT_TYPES.map((code) => (
                  <option key={code} value={code}>
                    {DOCUMENT_TYPE_LABELS[code]} ({code})
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cp-doc-number">{shared.documentNumberLabel}</Label>
              <Input
                id="cp-doc-number"
                className="font-mono tabular-nums"
                placeholder={getDocumentPlaceholder(documentType)}
                maxLength={SUNAT_DOCUMENT_TYPES[documentType].maxLength}
                inputMode={SUNAT_DOCUMENT_TYPES[documentType].numericOnly ? 'numeric' : 'text'}
                aria-invalid={createFeedback.state === 'invalid'}
                value={documentNumber}
                onChange={(e) => setDocumentNumber(e.target.value)}
                required
              />
              {createFeedback.state !== 'empty' && createFeedback.message ? (
                <p
                  className={`text-xs font-medium ${
                    createFeedback.state === 'valid' ? 'text-emerald-800' : 'text-destructive'
                  }`}
                >
                  {createFeedback.message}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="cp-legal-name">{shared.legalNameLabel}</Label>
              <Input
                id="cp-legal-name"
                placeholder={shared.legalNamePlaceholder}
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cp-trade-name">{shared.tradeNameLabel}</Label>
              <Input
                id="cp-trade-name"
                placeholder={shared.tradeNamePlaceholder}
                value={tradeName}
                onChange={(e) => setTradeName(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cp-phone">{shared.phoneLabel}</Label>
              <Input
                id="cp-phone"
                inputMode="tel"
                placeholder={shared.phonePlaceholder}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cp-email">{shared.emailLabel}</Label>
              <Input
                id="cp-email"
                type="email"
                placeholder={shared.emailPlaceholder}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="cp-address">{shared.addressLabel}</Label>
              <Input
                id="cp-address"
                placeholder={shared.addressPlaceholder}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </div>

            {canMarkDualRole ? (
              <div className="sm:col-span-2">
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium text-foreground">
                  <input
                    type="checkbox"
                    className="size-4 rounded border-input text-primary focus:ring-ring"
                    checked={alsoOtherRole}
                    onChange={(e) => setAlsoOtherRole(e.target.checked)}
                  />
                  <span>{modeCopy.alsoOtherRoleLabel}</span>
                </label>
              </div>
            ) : null}

            <div className="flex flex-col-reverse gap-2 pt-2 sm:col-span-2 sm:flex-row sm:items-center">
              <Button
                type="submit"
                disabled={createMutation.isPending}
                className="w-full sm:w-auto"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>
                  {createMutation.isPending ? shared.savingButton : shared.saveCreateButton}
                </span>
              </Button>
              <Link
                href={listHref}
                className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-input bg-card px-4 py-2 text-sm font-semibold text-foreground shadow-xs transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring sm:w-auto"
              >
                {shared.cancelButton}
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
