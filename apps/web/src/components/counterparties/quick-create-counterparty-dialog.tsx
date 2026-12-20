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
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError, type Counterparty, createCounterpartyItem } from '../../lib/api';
import { getDocumentPlaceholder, getLiveDocumentFeedback } from './counterparty-document-helpers';

interface QuickCreateCounterpartyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: 'customer' | 'supplier';
  initialQuery: string;
  canMarkDualRole: boolean;
  onCreated: (created: Counterparty) => void;
}

function inferInitialFields(raw: string): {
  documentType: CounterpartyDocumentType;
  documentNumber: string;
  legalName: string;
} {
  const trimmed = raw.trim();
  if (/^\d{11}$/.test(trimmed) || /^\d{9,10}$/.test(trimmed)) {
    return { documentType: '6', documentNumber: trimmed, legalName: '' };
  }
  if (/^\d{8}$/.test(trimmed) || /^\d{1,7}$/.test(trimmed)) {
    return { documentType: '1', documentNumber: trimmed, legalName: '' };
  }
  return { documentType: '6', documentNumber: '', legalName: trimmed };
}

export function QuickCreateCounterpartyDialog({
  open,
  onOpenChange,
  mode,
  initialQuery,
  canMarkDualRole,
  onCreated,
}: QuickCreateCounterpartyDialogProps) {
  const queryClient = useQueryClient();
  const modeCopy = mode === 'customer' ? UI_COPY.customers : UI_COPY.suppliers;
  const shared = UI_COPY.directoryShared;

  const [documentType, setDocumentType] = useState<CounterpartyDocumentType>('6');
  const [documentNumber, setDocumentNumber] = useState('');
  const [legalName, setLegalName] = useState('');
  const [tradeName, setTradeName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [alsoOtherRole, setAlsoOtherRole] = useState(false);
  const [formError, setFormError] = useState<{ text: string; canUnify?: boolean } | null>(null);

  useEffect(() => {
    if (!open) return;
    const inferred = inferInitialFields(initialQuery);
    setDocumentType(inferred.documentType);
    setDocumentNumber(inferred.documentNumber);
    setLegalName(inferred.legalName);
    setTradeName('');
    setPhone('');
    setEmail('');
    setAlsoOtherRole(false);
    setFormError(null);
  }, [open, initialQuery]);

  const createMutation = useMutation({
    mutationFn: (unifyIfExists?: boolean) =>
      createCounterpartyItem({
        isCustomer: mode === 'customer' ? true : canMarkDualRole && alsoOtherRole,
        isSupplier: mode === 'supplier' ? true : canMarkDualRole && alsoOtherRole,
        documentType,
        documentNumber: documentNumber.trim(),
        legalName: legalName.trim(),
        tradeName: tradeName.trim() || null,
        phone: phone.trim() || null,
        email: email.trim() || null,
        address: null,
        paymentTermsDays: 0,
        ...(unifyIfExists ? { unifyIfExists: true } : {}),
      }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ['counterparties'] });
      onCreated(created);
      onOpenChange(false);
    },
    onError: (err) => {
      const canUnify =
        canMarkDualRole &&
        err instanceof ApiError &&
        err.status === 409 &&
        err.problem?.title === 'Documento ya registrado en otro rol';
      setFormError({
        text: err instanceof Error ? err.message : 'No pudimos guardar el registro.',
        canUnify,
      });
    },
  });

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    setFormError(null);
    createMutation.mutate(false);
  }

  function handleOpenChange(nextOpen: boolean) {
    if (createMutation.isPending) return;
    onOpenChange(nextOpen);
  }

  const docFeedback = getLiveDocumentFeedback(documentType, documentNumber);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="bg-card sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{modeCopy.newTitle}</DialogTitle>
          <DialogDescription>{shared.quickCreateDialogDescription}</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="grid gap-3.5 sm:grid-cols-2">
          {formError ? (
            <div className="space-y-2 sm:col-span-2">
              <Alert tone="error">{formError.text}</Alert>
              {formError.canUnify ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={createMutation.isPending}
                  onClick={() => createMutation.mutate(true)}
                  className="w-full sm:w-auto"
                >
                  {modeCopy.unifyButton}
                </Button>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="quick-cp-doc-type">{shared.documentTypeLabel}</Label>
            <Select
              id="quick-cp-doc-type"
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
            <Label htmlFor="quick-cp-doc-number">{shared.documentNumberLabel}</Label>
            <Input
              id="quick-cp-doc-number"
              className="font-mono tabular-nums"
              placeholder={getDocumentPlaceholder(documentType)}
              maxLength={SUNAT_DOCUMENT_TYPES[documentType].maxLength}
              inputMode={SUNAT_DOCUMENT_TYPES[documentType].numericOnly ? 'numeric' : 'text'}
              aria-invalid={docFeedback.state === 'invalid'}
              value={documentNumber}
              onChange={(e) => setDocumentNumber(e.target.value)}
              required
            />
            {docFeedback.state !== 'empty' && docFeedback.message ? (
              <p
                className={`text-xs font-medium ${
                  docFeedback.state === 'valid' ? 'text-emerald-800' : 'text-destructive'
                }`}
              >
                {docFeedback.message}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="quick-cp-legal-name">{shared.legalNameLabel}</Label>
            <Input
              id="quick-cp-legal-name"
              placeholder={shared.legalNamePlaceholder}
              value={legalName}
              onChange={(e) => setLegalName(e.target.value)}
              required
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="quick-cp-trade-name">{shared.tradeNameLabel}</Label>
            <Input
              id="quick-cp-trade-name"
              placeholder={shared.tradeNamePlaceholder}
              value={tradeName}
              onChange={(e) => setTradeName(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="quick-cp-phone">{shared.phoneLabel}</Label>
            <Input
              id="quick-cp-phone"
              inputMode="tel"
              placeholder={shared.phonePlaceholder}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="quick-cp-email">{shared.emailLabel}</Label>
            <Input
              id="quick-cp-email"
              type="email"
              placeholder={shared.emailPlaceholder}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          {canMarkDualRole ? (
            <div className="sm:col-span-2">
              <label className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-sm font-medium text-foreground">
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

          <DialogFooter className="sm:col-span-2">
            <Button
              type="button"
              variant="outline"
              disabled={createMutation.isPending}
              onClick={() => handleOpenChange(false)}
            >
              {shared.cancelButton}
            </Button>
            <Button
              type="submit"
              data-testid="quick-create-counterparty-submit"
              disabled={createMutation.isPending}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>
                {createMutation.isPending ? shared.savingButton : shared.saveCreateButton}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
