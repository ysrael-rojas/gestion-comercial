'use client';

import { DOCUMENT_TYPE_LABELS, UI_COPY } from '@gestion-comercial/copy';
import {
  COUNTERPARTY_DOCUMENT_TYPES,
  type CounterpartyDocumentType,
  isValidCounterpartyDocument,
  normalizeCounterpartyDocument,
  SUNAT_DOCUMENT_TYPES,
} from '@gestion-comercial/domain';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@gestion-comercial/ui-web';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Search, Truck, Users, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  ApiError,
  type Counterparty,
  createCounterpartyItem,
  fetchCounterparties,
  type MeResponse,
  updateCounterpartyItem,
} from '../../lib/api';

type DirectoryMode = 'customer' | 'supplier';

interface DocumentFeedback {
  state: 'empty' | 'valid' | 'invalid';
  message?: string;
}

function getLiveDocumentFeedback(
  documentType: CounterpartyDocumentType,
  rawNumber: string,
): DocumentFeedback {
  const normalized = normalizeCounterpartyDocument(documentType, rawNumber);
  if (normalized.length === 0) {
    return { state: 'empty' };
  }

  if (isValidCounterpartyDocument(documentType, normalized)) {
    switch (documentType) {
      case '6':
        return { state: 'valid', message: UI_COPY.documentValidation.rucValid };
      case '1':
        return { state: 'valid', message: UI_COPY.documentValidation.dniValid };
      default:
        return { state: 'valid', message: UI_COPY.documentValidation.genericValid };
    }
  }

  switch (documentType) {
    case '6':
      return { state: 'invalid', message: UI_COPY.documentValidation.rucInvalid };
    case '1':
      return { state: 'invalid', message: UI_COPY.documentValidation.dniInvalid };
    case '4':
      return { state: 'invalid', message: UI_COPY.documentValidation.ceInvalid };
    case '7':
      return { state: 'invalid', message: UI_COPY.documentValidation.passportInvalid };
    case '0':
      return { state: 'invalid', message: UI_COPY.documentValidation.otherInvalid };
  }
}

function getDocumentPlaceholder(documentType: CounterpartyDocumentType): string {
  switch (documentType) {
    case '6':
      return UI_COPY.directoryShared.documentNumberPlaceholderRuc;
    case '1':
      return UI_COPY.directoryShared.documentNumberPlaceholderDni;
    default:
      return UI_COPY.directoryShared.documentNumberPlaceholderOther;
  }
}

function formatPaymentTerms(days: number): string {
  if (days <= 0) {
    return UI_COPY.directoryShared.cashTermsBadge;
  }
  return `${days} ${UI_COPY.directoryShared.daysTermsSuffix}`;
}

export function CounterpartyDirectoryView({ mode, me }: { mode: DirectoryMode; me: MeResponse }) {
  const queryClient = useQueryClient();
  const modeCopy = mode === 'customer' ? UI_COPY.customers : UI_COPY.suppliers;
  const shared = UI_COPY.directoryShared;

  const canCreate =
    me.role === 'admin' || me.role === 'cashier' || (mode === 'customer' && me.role === 'seller');
  const canEdit = me.role === 'admin' || me.role === 'cashier';
  const canMarkDualRole = me.role === 'admin' || me.role === 'cashier';

  const documentInputRef = useRef<HTMLInputElement>(null);

  // Create form state
  const [documentType, setDocumentType] = useState<CounterpartyDocumentType>('6');
  const [documentNumber, setDocumentNumber] = useState('');
  const [legalName, setLegalName] = useState('');
  const [tradeName, setTradeName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [paymentTermsDays, setPaymentTermsDays] = useState('0');
  const [alsoOtherRole, setAlsoOtherRole] = useState(false);

  const [createMessage, setCreateMessage] = useState<{
    tone: 'success' | 'error';
    text: string;
    canUnify?: boolean;
  } | null>(null);

  // Search & filter state
  const [searchInput, setSearchInput] = useState('');
  const [activeOnly, setActiveOnly] = useState(false);
  const [extraItems, setExtraItems] = useState<Counterparty[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [listMessage, setListMessage] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  // Edit dialog state
  const [editing, setEditing] = useState<Counterparty | null>(null);
  const [editDocType, setEditDocType] = useState<CounterpartyDocumentType>('6');
  const [editDocNumber, setEditDocNumber] = useState('');
  const [editLegalName, setEditLegalName] = useState('');
  const [editTradeName, setEditTradeName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editPaymentTerms, setEditPaymentTerms] = useState('0');
  const [editIsCustomer, setEditIsCustomer] = useState(true);
  const [editIsSupplier, setEditIsSupplier] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const trimmedQuery = searchInput.trim();

  const listQuery = useQuery({
    queryKey: ['counterparties', mode, trimmedQuery, activeOnly],
    queryFn: () =>
      fetchCounterparties({
        role: mode,
        q: trimmedQuery || undefined,
        activeOnly,
        limit: 25,
      }),
  });

  useEffect(() => {
    setExtraItems([]);
    setNextCursor(listQuery.data?.nextCursor ?? null);
  }, [listQuery.data]);

  function resetCreateForm() {
    setDocumentType('6');
    setDocumentNumber('');
    setLegalName('');
    setTradeName('');
    setPhone('');
    setEmail('');
    setAddress('');
    setPaymentTermsDays('0');
    setAlsoOtherRole(false);
  }

  function buildCreatePayload(unifyIfExists?: boolean) {
    const parsedDays = Number.parseInt(paymentTermsDays.trim() || '0', 10);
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
      paymentTermsDays: Number.isNaN(parsedDays) ? 0 : Math.max(0, parsedDays),
      ...(unifyIfExists ? { unifyIfExists: true } : {}),
    };
  }

  const createMutation = useMutation({
    mutationFn: (unifyIfExists?: boolean) =>
      createCounterpartyItem(buildCreatePayload(unifyIfExists)),
    onSuccess: async (_created, unifyIfExists) => {
      setCreateMessage({
        tone: 'success',
        text: unifyIfExists ? modeCopy.unifySuccess : modeCopy.createSuccess,
      });
      resetCreateForm();
      await queryClient.invalidateQueries({ queryKey: ['counterparties'] });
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

  const updateMutation = useMutation({
    mutationFn: (payload: { id: string; body: Parameters<typeof updateCounterpartyItem>[1] }) =>
      updateCounterpartyItem(payload.id, payload.body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['counterparties'] });
    },
  });

  function handleCreateSubmit(event: React.FormEvent) {
    event.preventDefault();
    setCreateMessage(null);
    createMutation.mutate(false);
  }

  function openEditDialog(item: Counterparty) {
    setEditing(item);
    setEditDocType(item.documentType);
    setEditDocNumber(item.documentNumber);
    setEditLegalName(item.legalName);
    setEditTradeName(item.tradeName ?? '');
    setEditPhone(item.phone ?? '');
    setEditEmail(item.email ?? '');
    setEditAddress(item.address ?? '');
    setEditPaymentTerms(String(item.paymentTermsDays));
    setEditIsCustomer(item.isCustomer);
    setEditIsSupplier(item.isSupplier);
    setEditError(null);
  }

  function handleEditSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!editing) return;
    setEditError(null);

    if (!editIsCustomer && !editIsSupplier) {
      setEditError('El registro debe mantenerse al menos como cliente o como proveedor.');
      return;
    }

    const parsedDays = Number.parseInt(editPaymentTerms.trim() || '0', 10);
    updateMutation.mutate(
      {
        id: editing.id,
        body: {
          isCustomer: editIsCustomer,
          isSupplier: editIsSupplier,
          documentType: editDocType,
          documentNumber: editDocNumber.trim(),
          legalName: editLegalName.trim(),
          tradeName: editTradeName.trim() || null,
          phone: editPhone.trim() || null,
          email: editEmail.trim() || null,
          address: editAddress.trim() || null,
          paymentTermsDays: Number.isNaN(parsedDays) ? 0 : Math.max(0, parsedDays),
        },
      },
      {
        onSuccess: () => {
          setEditing(null);
          setListMessage({ tone: 'success', text: modeCopy.updateSuccess });
        },
        onError: (err) => {
          setEditError(err instanceof Error ? err.message : 'No pudimos actualizar el registro.');
        },
      },
    );
  }

  function handleToggleActive(item: Counterparty) {
    setListMessage(null);
    updateMutation.mutate(
      {
        id: item.id,
        body: { isActive: !item.isActive },
      },
      {
        onSuccess: () => {
          setListMessage({ tone: 'success', text: modeCopy.updateSuccess });
        },
        onError: (err) => {
          setListMessage({
            tone: 'error',
            text: err instanceof Error ? err.message : 'No pudimos cambiar el estado.',
          });
        },
      },
    );
  }

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchCounterparties({
        role: mode,
        q: trimmedQuery || undefined,
        activeOnly,
        limit: 25,
        cursor: nextCursor,
      });
      setExtraItems((prev) => [...prev, ...page.items]);
      setNextCursor(page.nextCursor);
    } finally {
      setLoadingMore(false);
    }
  }

  const createFeedback = getLiveDocumentFeedback(documentType, documentNumber);
  const editFeedback = getLiveDocumentFeedback(editDocType, editDocNumber);
  const items = [...(listQuery.data?.items ?? []), ...extraItems];
  const HeaderIcon = mode === 'customer' ? Users : Truck;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <HeaderIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">{modeCopy.title}</h1>
            <p className="text-sm text-muted-foreground">{modeCopy.subtitle}</p>
          </div>
        </div>
      </div>

      {!canCreate ? <Alert tone="info">{modeCopy.readOnlyBanner}</Alert> : null}

      {canCreate ? (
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
                  ref={documentInputRef}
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

              <div className="space-y-1.5">
                <Label htmlFor="cp-payment-terms">{shared.paymentTermsLabel}</Label>
                <Input
                  id="cp-payment-terms"
                  type="number"
                  min={0}
                  max={365}
                  inputMode="numeric"
                  className="font-mono tabular-nums"
                  value={paymentTermsDays}
                  onChange={(e) => setPaymentTermsDays(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{shared.paymentTermsHint}</p>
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

              <div className="sm:col-span-2">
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
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <Card className="space-y-4">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <CardTitle className="text-lg">
            <h2>{modeCopy.listTitle}</h2>
          </CardTitle>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="w-full space-y-1 sm:w-80">
              <Label htmlFor="cp-search" className="text-xs">
                Buscar
              </Label>
              <div className="relative flex items-center gap-2">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    id="cp-search"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder={modeCopy.searchPlaceholder}
                    className="pl-9"
                  />
                </div>
                {searchInput.length > 0 ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setSearchInput('')}
                    className="shrink-0"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                    <span>{shared.clearSearchButton}</span>
                  </Button>
                ) : null}
              </div>
            </div>

            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm font-medium text-foreground">
              <input
                type="checkbox"
                className="size-4 rounded border-input text-primary focus:ring-ring"
                checked={activeOnly}
                onChange={(e) => setActiveOnly(e.target.checked)}
              />
              <span>{shared.activeOnlyLabel}</span>
            </label>
          </div>
        </CardHeader>

        <Separator />

        <CardContent className="space-y-4">
          {listMessage ? <Alert tone={listMessage.tone}>{listMessage.text}</Alert> : null}

          {listQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Cargando registros...</p>
          ) : listQuery.error ? (
            <Alert tone="error">No pudimos cargar el directorio en este momento.</Alert>
          ) : items.length === 0 ? (
            trimmedQuery.length > 0 ? (
              <div className="space-y-3 rounded-lg border border-dashed border-border bg-muted/40 px-4 py-8 text-center">
                <h3 className="text-base font-bold text-foreground">
                  {modeCopy.noResultsPrefix} “{trimmedQuery}”.
                </h3>
                <div>
                  <Button type="button" variant="outline" onClick={() => setSearchInput('')}>
                    {shared.clearSearchButton}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border border-dashed border-border bg-muted/40 px-4 py-8 text-center">
                <h3 className="text-base font-bold text-foreground">{modeCopy.emptyTitle}</h3>
                <p className="text-sm text-muted-foreground">{modeCopy.emptyDescription}</p>
                {canCreate ? (
                  <div>
                    <Button
                      type="button"
                      onClick={() => documentInputRef.current?.focus()}
                      className="w-full sm:w-auto"
                    >
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      <span>{modeCopy.emptyAction}</span>
                    </Button>
                  </div>
                ) : null}
              </div>
            )
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{mode === 'customer' ? 'Cliente' : 'Proveedor'}</TableHead>
                  <TableHead>Documento y plazo</TableHead>
                  {canEdit ? <TableHead className="text-right">Acciones</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => {
                  const hasOtherRole = mode === 'customer' ? item.isSupplier : item.isCustomer;
                  const docLabel = DOCUMENT_TYPE_LABELS[item.documentType];
                  const termsText = formatPaymentTerms(item.paymentTermsDays);

                  return (
                    <TableRow key={item.id} data-testid={`counterparty-row-${item.documentNumber}`}>
                      <TableCell className="whitespace-normal">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-foreground">
                            {item.legalName}
                          </span>
                          <Badge variant={item.isActive ? 'success' : 'neutral'}>
                            {item.isActive ? shared.activeBadge : shared.inactiveBadge}
                          </Badge>
                          {hasOtherRole ? (
                            <Badge variant="info">{modeCopy.otherRoleBadge}</Badge>
                          ) : null}
                        </div>
                        {item.tradeName ? (
                          <p className="mt-0.5 text-xs text-muted-foreground">{item.tradeName}</p>
                        ) : null}
                        {item.phone || item.email ? (
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {[item.phone, item.email].filter(Boolean).join(' · ')}
                          </p>
                        ) : null}
                      </TableCell>

                      <TableCell className="align-top">
                        <div className="font-mono text-sm font-semibold text-foreground tabular-nums">
                          {docLabel} {item.documentNumber}
                        </div>
                        <div className="mt-0.5 text-xs text-muted-foreground">{termsText}</div>
                      </TableCell>

                      {canEdit ? (
                        <TableCell className="align-top text-right">
                          <div className="flex flex-wrap justify-end gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openEditDialog(item)}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{shared.editButton}</span>
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={updateMutation.isPending}
                              onClick={() => handleToggleActive(item)}
                            >
                              {item.isActive ? shared.deactivateButton : shared.activateButton}
                            </Button>
                          </div>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}

          {nextCursor ? (
            <div>
              <Button variant="outline" onClick={handleLoadMore} disabled={loadingMore}>
                {modeCopy.loadMoreButton}
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{shared.editDialogTitle}</DialogTitle>
            <DialogDescription>{shared.editDialogDescription}</DialogDescription>
          </DialogHeader>

          <form onSubmit={handleEditSubmit} className="space-y-4">
            {editError ? <Alert tone="error">{editError}</Alert> : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="edit-cp-doc-type">{shared.documentTypeLabel}</Label>
                <Select
                  id="edit-cp-doc-type"
                  value={editDocType}
                  onChange={(e) => setEditDocType(e.target.value as CounterpartyDocumentType)}
                >
                  {COUNTERPARTY_DOCUMENT_TYPES.map((code) => (
                    <option key={code} value={code}>
                      {DOCUMENT_TYPE_LABELS[code]} ({code})
                    </option>
                  ))}
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-cp-doc-number">{shared.documentNumberLabel}</Label>
                <Input
                  id="edit-cp-doc-number"
                  className="font-mono tabular-nums"
                  maxLength={SUNAT_DOCUMENT_TYPES[editDocType].maxLength}
                  aria-invalid={editFeedback.state === 'invalid'}
                  value={editDocNumber}
                  onChange={(e) => setEditDocNumber(e.target.value)}
                  required
                />
                {editFeedback.state === 'invalid' && editFeedback.message ? (
                  <p className="text-xs font-medium text-destructive">{editFeedback.message}</p>
                ) : null}
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="edit-cp-legal-name">{shared.legalNameLabel}</Label>
                <Input
                  id="edit-cp-legal-name"
                  value={editLegalName}
                  onChange={(e) => setEditLegalName(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-cp-trade-name">{shared.tradeNameLabel}</Label>
                <Input
                  id="edit-cp-trade-name"
                  value={editTradeName}
                  onChange={(e) => setEditTradeName(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-cp-payment-terms">{shared.paymentTermsLabel}</Label>
                <Input
                  id="edit-cp-payment-terms"
                  type="number"
                  min={0}
                  max={365}
                  className="font-mono tabular-nums"
                  value={editPaymentTerms}
                  onChange={(e) => setEditPaymentTerms(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-cp-phone">{shared.phoneLabel}</Label>
                <Input
                  id="edit-cp-phone"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-cp-email">{shared.emailLabel}</Label>
                <Input
                  id="edit-cp-email"
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="edit-cp-address">{shared.addressLabel}</Label>
                <Input
                  id="edit-cp-address"
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 border-t border-border pt-3">
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
                <input
                  type="checkbox"
                  className="size-4 rounded border-input text-primary focus:ring-ring"
                  checked={editIsCustomer}
                  onChange={(e) => setEditIsCustomer(e.target.checked)}
                />
                <span>{shared.isCustomerLabel}</span>
              </label>

              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
                <input
                  type="checkbox"
                  className="size-4 rounded border-input text-primary focus:ring-ring"
                  checked={editIsSupplier}
                  onChange={(e) => setEditIsSupplier(e.target.checked)}
                />
                <span>{shared.isSupplierLabel}</span>
              </label>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                {shared.cancelButton}
              </Button>
              <Button type="submit" disabled={updateMutation.isPending}>
                {updateMutation.isPending ? shared.savingButton : shared.saveEditButton}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
