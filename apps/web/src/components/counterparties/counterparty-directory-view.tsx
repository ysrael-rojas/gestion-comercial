'use client';

import { DOCUMENT_TYPE_LABELS, UI_COPY } from '@gestion-comercial/copy';
import {
  COUNTERPARTY_DOCUMENT_TYPES,
  type CounterpartyDocumentType,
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
  type ColumnDef,
  DataTable,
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
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Search, Truck, Users, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type Counterparty,
  fetchCounterparties,
  type MeResponse,
  updateCounterpartyItem,
} from '../../lib/api';
import { useDebouncedValue } from '../../lib/use-debounced-value';
import { useUrlTableState } from '../../lib/use-url-table-state';
import { getLiveDocumentFeedback } from './counterparty-document-helpers';

const COUNTERPARTY_SORT_KEYS = ['legalName', 'documentNumber', 'isActive', 'createdAt'] as const;
type CounterpartySortKey = (typeof COUNTERPARTY_SORT_KEYS)[number];

type DirectoryMode = 'customer' | 'supplier';

export function CounterpartyDirectoryView({ mode, me }: { mode: DirectoryMode; me: MeResponse }) {
  const queryClient = useQueryClient();
  const modeCopy = mode === 'customer' ? UI_COPY.customers : UI_COPY.suppliers;
  const shared = UI_COPY.directoryShared;
  const newHref = mode === 'customer' ? '/clientes/nuevo' : '/proveedores/nuevo';

  const canCreate =
    me.role === 'admin' || me.role === 'cashier' || (mode === 'customer' && me.role === 'seller');
  const canEdit = me.role === 'admin' || me.role === 'cashier';

  // Search & filter state (synced with URL)
  const tableState = useUrlTableState<CounterpartySortKey>({
    defaultLimit: 25,
    defaultSortBy: 'legalName',
    defaultSortDir: 'asc',
    allowedSortKeys: COUNTERPARTY_SORT_KEYS,
  });

  const urlQuery = tableState.getParam('q');
  const activeOnly = tableState.getParam('activeOnly') === 'true';
  const createdParam = tableState.getParam('created');
  const unifiedParam = tableState.getParam('unified');

  const { updateParams } = tableState;
  const [searchInput, setSearchInput] = useState(urlQuery);
  const debouncedSearch = useDebouncedValue(searchInput.trim(), 300);
  const lastSyncedQueryRef = useRef(urlQuery);

  useEffect(() => {
    if (urlQuery !== lastSyncedQueryRef.current) {
      lastSyncedQueryRef.current = urlQuery;
      setSearchInput(urlQuery);
    }
  }, [urlQuery]);

  useEffect(() => {
    if (debouncedSearch !== lastSyncedQueryRef.current) {
      lastSyncedQueryRef.current = debouncedSearch;
      updateParams({ q: debouncedSearch || null }, true);
    }
  }, [debouncedSearch, updateParams]);

  const [listMessage, setListMessage] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (createdParam === '1') {
      setListMessage({ tone: 'success', text: modeCopy.createSuccess });
      updateParams({ created: null, unified: null }, false);
    } else if (unifiedParam === '1') {
      setListMessage({ tone: 'success', text: modeCopy.unifySuccess });
      updateParams({ created: null, unified: null }, false);
    }
  }, [createdParam, modeCopy.createSuccess, modeCopy.unifySuccess, unifiedParam, updateParams]);

  // Edit dialog state
  const [editing, setEditing] = useState<Counterparty | null>(null);
  const [editDocType, setEditDocType] = useState<CounterpartyDocumentType>('6');
  const [editDocNumber, setEditDocNumber] = useState('');
  const [editLegalName, setEditLegalName] = useState('');
  const [editTradeName, setEditTradeName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editIsCustomer, setEditIsCustomer] = useState(true);
  const [editIsSupplier, setEditIsSupplier] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: [
      'counterparties',
      mode,
      tableState.page,
      tableState.limit,
      tableState.sortBy,
      tableState.sortDir,
      urlQuery,
      activeOnly,
    ],
    placeholderData: keepPreviousData,
    queryFn: () =>
      fetchCounterparties({
        role: mode,
        q: urlQuery || undefined,
        activeOnly,
        limit: tableState.limit,
        page: tableState.page,
        sortBy: tableState.sortBy,
        sortDir: tableState.sortDir,
      }),
  });

  const updateMutation = useMutation({
    mutationFn: (payload: { id: string; body: Parameters<typeof updateCounterpartyItem>[1] }) =>
      updateCounterpartyItem(payload.id, payload.body),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['counterparties'] });
    },
  });

  const openEditDialog = useCallback((item: Counterparty) => {
    setEditing(item);
    setEditDocType(item.documentType);
    setEditDocNumber(item.documentNumber);
    setEditLegalName(item.legalName);
    setEditTradeName(item.tradeName ?? '');
    setEditPhone(item.phone ?? '');
    setEditEmail(item.email ?? '');
    setEditAddress(item.address ?? '');
    setEditIsCustomer(item.isCustomer);
    setEditIsSupplier(item.isSupplier);
    setEditError(null);
  }, []);

  function handleEditSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!editing) return;
    setEditError(null);

    if (!editIsCustomer && !editIsSupplier) {
      setEditError('El registro debe mantenerse al menos como cliente o como proveedor.');
      return;
    }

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

  const handleToggleActive = useCallback(
    (item: Counterparty) => {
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
    },
    [modeCopy.updateSuccess, updateMutation],
  );

  const editFeedback = getLiveDocumentFeedback(editDocType, editDocNumber);
  const items = listQuery.data?.items ?? [];
  const totalCount = listQuery.data?.totalCount ?? 0;
  const HeaderIcon = mode === 'customer' ? Users : Truck;
  const hasFilters = Boolean(urlQuery || activeOnly);

  function clearFilters() {
    setSearchInput('');
    tableState.clearAll();
  }

  const columns = useMemo<ColumnDef<Counterparty, unknown>[]>(() => {
    const baseCols: ColumnDef<Counterparty, unknown>[] = [
      {
        id: 'legalName',
        accessorKey: 'legalName',
        meta: {
          label: mode === 'customer' ? 'Cliente' : 'Proveedor',
          sortKey: 'legalName',
          hideable: false,
          cellClassName: 'whitespace-normal',
        },
        header: mode === 'customer' ? 'Cliente' : 'Proveedor',
        cell: ({ row }) => {
          const item = row.original;
          const hasOtherRole = mode === 'customer' ? item.isSupplier : item.isCustomer;
          return (
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-foreground">{item.legalName}</span>
                {hasOtherRole ? <Badge variant="info">{modeCopy.otherRoleBadge}</Badge> : null}
              </div>
              {item.tradeName ? (
                <p className="mt-0.5 text-xs text-muted-foreground">{item.tradeName}</p>
              ) : null}
              {item.phone || item.email ? (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {[item.phone, item.email].filter(Boolean).join(' · ')}
                </p>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'documentNumber',
        accessorKey: 'documentNumber',
        meta: { label: 'Documento', sortKey: 'documentNumber' },
        header: 'Documento',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="font-mono text-sm font-semibold text-foreground tabular-nums">
              {DOCUMENT_TYPE_LABELS[item.documentType]} {item.documentNumber}
            </div>
          );
        },
      },
      {
        id: 'isActive',
        accessorKey: 'isActive',
        meta: { label: 'Estado', sortKey: 'isActive' },
        header: 'Estado',
        cell: ({ row }) => (
          <Badge variant={row.original.isActive ? 'success' : 'neutral'}>
            {row.original.isActive ? shared.activeBadge : shared.inactiveBadge}
          </Badge>
        ),
      },
    ];

    if (canEdit) {
      baseCols.push({
        id: 'actions',
        enableSorting: false,
        meta: { label: 'Acciones', align: 'right', hideable: false },
        header: 'Acciones',
        cell: ({ row }) => {
          const item = row.original;
          return (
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
          );
        },
      });
    }

    return baseCols;
  }, [
    canEdit,
    handleToggleActive,
    mode,
    modeCopy.otherRoleBadge,
    openEditDialog,
    updateMutation.isPending,
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <HeaderIcon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">{modeCopy.title}</h1>
            <p className="text-sm text-muted-foreground">{modeCopy.subtitle}</p>
          </div>
        </div>

        {canCreate ? (
          <Link
            href={newHref}
            data-testid={`new-${mode}-link`}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{modeCopy.newButton}</span>
          </Link>
        ) : null}
      </div>

      {!canCreate ? <Alert tone="info">{modeCopy.readOnlyBanner}</Alert> : null}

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
                onChange={(e) =>
                  tableState.updateParams({ activeOnly: e.target.checked ? 'true' : null }, true)
                }
              />
              <span>{shared.activeOnlyLabel}</span>
            </label>
          </div>
        </CardHeader>

        <Separator />

        <CardContent className="space-y-4">
          {listMessage ? <Alert tone={listMessage.tone}>{listMessage.text}</Alert> : null}

          <DataTable
            tableId={`counterparties-${mode}`}
            columns={columns}
            data={items}
            getRowId={(row) => row.id}
            getRowTestId={(row) => `counterparty-row-${row.documentNumber}`}
            manualPagination
            page={tableState.page}
            pageSize={tableState.limit}
            totalCount={totalCount}
            onPageChange={tableState.setPage}
            onPageSizeChange={tableState.setLimit}
            manualSorting
            sortBy={tableState.sortBy}
            sortDir={tableState.sortDir}
            onSortChange={tableState.setSort}
            isLoading={listQuery.isLoading}
            isFetching={listQuery.isFetching}
            errorMessage={
              listQuery.error ? 'No pudimos cargar el directorio en este momento.' : null
            }
            hasActiveFilters={hasFilters}
            onResetFilters={clearFilters}
            toolbarLeft={
              <span className="text-xs font-semibold text-slate-700 tabular-nums">
                {totalCount}{' '}
                {mode === 'customer'
                  ? totalCount === 1
                    ? 'cliente'
                    : 'clientes'
                  : totalCount === 1
                    ? 'proveedor'
                    : 'proveedores'}
              </span>
            }
            emptyIcon={<HeaderIcon className="h-6 w-6" aria-hidden="true" />}
            emptyTitle={
              urlQuery.length > 0
                ? `${modeCopy.noResultsPrefix} “${urlQuery}”.`
                : modeCopy.emptyTitle
            }
            emptyDescription={urlQuery.length > 0 ? undefined : modeCopy.emptyDescription}
            emptyAction={
              urlQuery.length > 0 ? (
                <Button type="button" variant="outline" onClick={clearFilters}>
                  {shared.clearSearchButton}
                </Button>
              ) : canCreate ? (
                <Link
                  href={newHref}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-base font-semibold text-primary-foreground shadow-xs transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:w-auto"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  <span>{modeCopy.emptyAction}</span>
                </Link>
              ) : null
            }
            labels={UI_COPY.dataTable}
            renderMobileCard={(item) => {
              const hasOtherRole = mode === 'customer' ? item.isSupplier : item.isCustomer;
              const docLabel = DOCUMENT_TYPE_LABELS[item.documentType];
              return (
                <div
                  className="space-y-2.5"
                  data-testid={`counterparty-row-${item.documentNumber}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-foreground">{item.legalName}</span>
                    <Badge variant={item.isActive ? 'success' : 'neutral'}>
                      {item.isActive ? shared.activeBadge : shared.inactiveBadge}
                    </Badge>
                    {hasOtherRole ? <Badge variant="info">{modeCopy.otherRoleBadge}</Badge> : null}
                  </div>
                  <p className="font-mono text-xs font-semibold text-muted-foreground tabular-nums">
                    {docLabel} {item.documentNumber}
                  </p>
                  {item.phone || item.email ? (
                    <p className="text-xs text-muted-foreground">
                      {[item.phone, item.email].filter(Boolean).join(' · ')}
                    </p>
                  ) : null}
                  {canEdit ? (
                    <div className="flex flex-wrap gap-2 pt-1">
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
                  ) : null}
                </div>
              );
            }}
          />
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

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="edit-cp-trade-name">{shared.tradeNameLabel}</Label>
                <Input
                  id="edit-cp-trade-name"
                  value={editTradeName}
                  onChange={(e) => setEditTradeName(e.target.value)}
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
