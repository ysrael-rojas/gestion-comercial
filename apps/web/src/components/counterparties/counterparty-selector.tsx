'use client';

import { DOCUMENT_TYPE_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Badge, Button, Input, Label } from '@gestion-comercial/ui-web';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronDown, Clock, Loader2, Plus, Search, UserCheck, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type Counterparty, fetchCounterparties } from '../../lib/api';
import { useDebouncedValue } from '../../lib/use-debounced-value';
import { QuickCreateCounterpartyDialog } from './quick-create-counterparty-dialog';

const MAX_RECENTS = 4;

function getRecentsStorageKey(kind: 'customer' | 'supplier'): string {
  return `gc_recent_counterparties_${kind}`;
}

function readRecents(kind: 'customer' | 'supplier'): Counterparty[] {
  try {
    const raw = window.localStorage.getItem(getRecentsStorageKey(kind));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is Counterparty =>
          typeof item === 'object' &&
          item !== null &&
          typeof item.id === 'string' &&
          typeof item.legalName === 'string' &&
          typeof item.documentNumber === 'string' &&
          typeof item.documentType === 'string',
      )
      .slice(0, MAX_RECENTS);
  } catch {
    return [];
  }
}

function saveRecent(kind: 'customer' | 'supplier', item: Counterparty): Counterparty[] {
  const existing = readRecents(kind);
  const next = [item, ...existing.filter((entry) => entry.id !== item.id)].slice(0, MAX_RECENTS);
  try {
    window.localStorage.setItem(getRecentsStorageKey(kind), JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return (parts[0] ?? '').slice(0, 2).toUpperCase();
  return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase();
}

function HighlightMatch({ text, query }: { text: string; query: string }) {
  const trimmed = query.trim();
  if (!trimmed) {
    return <>{text}</>;
  }

  const lowerText = text.toLowerCase();
  const lowerQuery = trimmed.toLowerCase();
  const segments: Array<{ start: number; value: string; match: boolean }> = [];

  let cursor = 0;
  let matchIndex = lowerText.indexOf(lowerQuery, cursor);
  while (matchIndex !== -1) {
    if (matchIndex > cursor) {
      segments.push({
        start: cursor,
        value: text.slice(cursor, matchIndex),
        match: false,
      });
    }
    segments.push({
      start: matchIndex,
      value: text.slice(matchIndex, matchIndex + lowerQuery.length),
      match: true,
    });
    cursor = matchIndex + lowerQuery.length;
    matchIndex = lowerText.indexOf(lowerQuery, cursor);
  }

  if (cursor < text.length) {
    segments.push({ start: cursor, value: text.slice(cursor), match: false });
  }

  return (
    <>
      {segments.map((segment) =>
        segment.match ? (
          <mark
            key={`${segment.start}-${segment.match}`}
            className="rounded bg-primary/15 px-0.5 font-bold text-primary"
          >
            {segment.value}
          </mark>
        ) : (
          <span key={`${segment.start}-${segment.match}`}>{segment.value}</span>
        ),
      )}
    </>
  );
}

interface CounterpartySelectorProps {
  kind: 'customer' | 'supplier';
  selected: Counterparty | null;
  onSelect: (item: Counterparty | null) => void;
  label?: string;
  inputId?: string;
  placeholder?: string;
  compact?: boolean;
  allowQuickGeneric?: boolean;
  canCreate?: boolean;
  canMarkDualRole?: boolean;
}

export function CounterpartySelector({
  kind,
  selected,
  onSelect,
  label,
  inputId,
  placeholder,
  compact = false,
  allowQuickGeneric = false,
  canCreate = false,
  canMarkDualRole = false,
}: CounterpartySelectorProps) {
  const modeCopy = kind === 'customer' ? UI_COPY.customers : UI_COPY.suppliers;
  const shared = UI_COPY.directoryShared;
  const resolvedInputId = inputId ?? `selector-${kind}`;
  const listboxId = `${resolvedInputId}-listbox`;

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [recents, setRecents] = useState<Counterparty[]>([]);
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createInitialQuery, setCreateInitialQuery] = useState('');

  const trimmed = query.trim();
  const debouncedQuery = useDebouncedValue(trimmed, 250);

  useEffect(() => {
    setRecents(readRecents(kind));
  }, [kind]);

  useEffect(() => {
    if (!open) return;
    function handleOutsideMouseDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideMouseDown);
    return () => document.removeEventListener('mousedown', handleOutsideMouseDown);
  }, [open]);

  const listQuery = useQuery({
    queryKey: ['counterparties', 'selector', kind, debouncedQuery],
    placeholderData: keepPreviousData,
    enabled: open && !selected,
    queryFn: () =>
      fetchCounterparties({
        role: kind,
        q: debouncedQuery || undefined,
        activeOnly: true,
        limit: 10,
      }),
  });

  const genericQuery = useQuery({
    queryKey: ['counterparties', 'generic-customer'],
    enabled: allowQuickGeneric && kind === 'customer' && !selected,
    staleTime: 5 * 60_000,
    queryFn: () =>
      fetchCounterparties({
        role: 'customer',
        q: 'Sin identificar',
        activeOnly: true,
        limit: 5,
      }),
  });

  const genericCustomer = useMemo(() => {
    const items = genericQuery.data?.items ?? [];
    return (
      items.find(
        (item) =>
          item.documentNumber === '00000000' ||
          item.legalName.toLowerCase().includes('sin identificar'),
      ) ?? null
    );
  }, [genericQuery.data]);

  const serverOptions = listQuery.data?.items ?? [];
  const showRecentsSection = trimmed.length === 0 && recents.length > 0;

  const recentOptions = useMemo(
    () => (showRecentsSection ? recents : []),
    [recents, showRecentsSection],
  );

  const otherOptions = useMemo(() => {
    if (!showRecentsSection) return serverOptions;
    const recentIds = new Set(recents.map((entry) => entry.id));
    return serverOptions.filter((item) => !recentIds.has(item.id));
  }, [recents, serverOptions, showRecentsSection]);

  const flatOptions = useMemo(
    () => [...recentOptions, ...otherOptions],
    [otherOptions, recentOptions],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset active option when query or list changes
  useEffect(() => {
    setHighlightedIndex(0);
  }, [debouncedQuery, flatOptions.length]);

  const selectItem = useCallback(
    (item: Counterparty) => {
      const nextRecents = saveRecent(kind, item);
      setRecents(nextRecents);
      onSelect(item);
      setQuery('');
      setOpen(false);
    },
    [kind, onSelect],
  );

  function handleChangeSelection() {
    onSelect(null);
    setQuery('');
    setOpen(true);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (flatOptions.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % flatOptions.length);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (flatOptions.length > 0) {
        setHighlightedIndex((prev) => (prev - 1 + flatOptions.length) % flatOptions.length);
      }
      return;
    }

    if (event.key === 'Enter') {
      if (open && flatOptions.length > 0) {
        const activeItem = flatOptions[highlightedIndex] ?? flatOptions[0];
        if (activeItem) {
          event.preventDefault();
          selectItem(activeItem);
        }
      }
      return;
    }

    if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
    }
  }

  function openQuickCreate() {
    setCreateInitialQuery(trimmed);
    setOpen(false);
    setCreateDialogOpen(true);
  }

  function renderOption(item: Counterparty, optionIndex: number) {
    const isHighlighted = optionIndex === highlightedIndex;
    const hasOtherRole = kind === 'customer' ? item.isSupplier : item.isCustomer;

    return (
      <div
        key={item.id}
        id={`${listboxId}-opt-${item.id}`}
        role="option"
        tabIndex={-1}
        aria-selected={isHighlighted}
      >
        <button
          type="button"
          onMouseEnter={() => setHighlightedIndex(optionIndex)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => selectItem(item)}
          className={`flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
            isHighlighted ? 'bg-primary/10 text-foreground' : 'hover:bg-muted/80'
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="truncate text-sm font-semibold text-foreground">
                <HighlightMatch text={item.legalName} query={trimmed} />
              </p>
              {hasOtherRole ? (
                <Badge variant="info" className="px-1.5 py-0 text-[10px]">
                  {modeCopy.otherRoleBadge}
                </Badge>
              ) : null}
            </div>
            {item.tradeName ? (
              <p className="truncate text-xs text-muted-foreground">
                <HighlightMatch text={item.tradeName} query={trimmed} />
              </p>
            ) : null}
          </div>

          <Badge variant="neutral" className="shrink-0 font-mono text-[11px] tabular-nums">
            <span>{DOCUMENT_TYPE_LABELS[item.documentType]}</span>{' '}
            <HighlightMatch text={item.documentNumber} query={trimmed} />
          </Badge>
        </button>
      </div>
    );
  }

  const activeOption = open ? flatOptions[highlightedIndex] : undefined;
  const quickCreateLabel =
    trimmed.length > 0
      ? `${shared.quickCreatePrefix} “${trimmed}”`
      : kind === 'customer'
        ? shared.quickCreateCustomerButton
        : shared.quickCreateSupplierButton;

  return (
    <div ref={containerRef} className="space-y-2">
      {label || (allowQuickGeneric && kind === 'customer' && !selected && genericCustomer) ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {label ? <Label htmlFor={resolvedInputId}>{label}</Label> : <span />}
          {allowQuickGeneric && kind === 'customer' && !selected && genericCustomer ? (
            <button
              type="button"
              data-testid="quick-generic-customer-btn"
              onClick={() => selectItem(genericCustomer)}
              className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-secondary px-2.5 py-1 text-xs font-semibold text-secondary-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
            >
              <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{shared.quickGenericCustomerButton}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {selected ? (
        compact ? (
          <div className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-1.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-foreground">{selected.legalName}</p>
            </div>
            <button
              type="button"
              aria-label={shared.clearSelectionLabel}
              onClick={() => {
                onSelect(null);
                setQuery('');
              }}
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/35 bg-primary/5 p-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-xs font-bold text-primary">
                {getInitials(selected.legalName)}
              </span>
              <div className="min-w-0 space-y-0.5">
                <p className="truncate text-sm font-bold text-foreground">{selected.legalName}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="neutral" className="font-mono text-[11px] tabular-nums">
                    {DOCUMENT_TYPE_LABELS[selected.documentType]} {selected.documentNumber}
                  </Badge>
                  {selected.tradeName ? (
                    <span className="truncate text-xs text-muted-foreground">
                      {selected.tradeName}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>

            <Button type="button" variant="outline" size="sm" onClick={handleChangeSelection}>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{shared.changeSelectionButton}</span>
            </Button>
          </div>
        )
      ) : (
        <div className="relative">
          <div className="relative flex items-center">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              ref={inputRef}
              id={resolvedInputId}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={open}
              aria-controls={listboxId}
              aria-activedescendant={
                activeOption ? `${listboxId}-opt-${activeOption.id}` : undefined
              }
              autoComplete="off"
              value={query}
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                if (!open) setOpen(true);
              }}
              onKeyDown={handleKeyDown}
              placeholder={placeholder ?? modeCopy.selectorPlaceholder}
              className="pr-16 pl-9"
            />
            <div className="absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-0.5">
              {open && listQuery.isFetching ? (
                <Loader2
                  className="h-4 w-4 animate-spin text-muted-foreground"
                  aria-label={shared.searchingHint}
                />
              ) : null}
              {query.length > 0 ? (
                <button
                  type="button"
                  aria-label={shared.clearSearchButton}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                aria-label={open ? 'Cerrar lista' : 'Abrir lista'}
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setOpen((prev) => !prev);
                  if (!open) inputRef.current?.focus();
                }}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <ChevronDown
                  className={`h-4 w-4 transition-transform duration-150 ${
                    open ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {open ? (
            <div className="absolute right-0 left-0 z-40 mt-1.5 overflow-hidden rounded-xl border border-border bg-popover shadow-lg">
              <div
                id={listboxId}
                role="listbox"
                aria-label={modeCopy.listTitle}
                className="max-h-72 divide-y divide-border/60 overflow-y-auto"
              >
                {recentOptions.length > 0 ? (
                  <>
                    <div
                      role="presentation"
                      className="flex items-center gap-1.5 bg-muted/40 px-3 py-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase"
                    >
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      <span>{shared.recentSectionLabel}</span>
                    </div>
                    {recentOptions.map((item, idx) => renderOption(item, idx))}
                  </>
                ) : null}

                {otherOptions.length > 0 ? (
                  <>
                    {recentOptions.length > 0 ? (
                      <div
                        role="presentation"
                        className="bg-muted/40 px-3 py-1.5 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase"
                      >
                        {shared.suggestionsSectionLabel}
                      </div>
                    ) : null}
                    {otherOptions.map((item, idx) =>
                      renderOption(item, recentOptions.length + idx),
                    )}
                  </>
                ) : null}

                {flatOptions.length === 0 && !listQuery.isLoading ? (
                  <div
                    role="presentation"
                    className="px-3 py-4 text-center text-sm text-muted-foreground"
                  >
                    {trimmed.length > 0
                      ? `${modeCopy.noResultsPrefix} “${trimmed}”.`
                      : modeCopy.emptyTitle}
                  </div>
                ) : null}

                {flatOptions.length === 0 && listQuery.isLoading ? (
                  <div
                    role="presentation"
                    className="px-3 py-4 text-center text-sm text-muted-foreground"
                  >
                    {shared.searchingHint}
                  </div>
                ) : null}
              </div>

              {canCreate ? (
                <div className="border-t border-border bg-muted/30 p-1.5">
                  <button
                    type="button"
                    data-testid={`quick-create-${kind}-btn`}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={openQuickCreate}
                    className="flex min-h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-primary/40 bg-card px-3 text-sm font-semibold text-primary transition-colors hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{quickCreateLabel}</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {canCreate ? (
        <QuickCreateCounterpartyDialog
          open={createDialogOpen}
          onOpenChange={setCreateDialogOpen}
          mode={kind}
          initialQuery={createInitialQuery}
          canMarkDualRole={canMarkDualRole}
          onCreated={selectItem}
        />
      ) : null}
    </div>
  );
}
