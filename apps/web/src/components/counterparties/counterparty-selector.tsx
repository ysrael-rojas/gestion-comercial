'use client';

import { DOCUMENT_TYPE_LABELS, UI_COPY } from '@gestion-comercial/copy';
import { Badge, Button, Input, Label } from '@gestion-comercial/ui-web';
import { useQuery } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import { useState } from 'react';
import { type Counterparty, fetchCounterparties } from '../../lib/api';

interface CounterpartySelectorProps {
  kind: 'customer' | 'supplier';
  selected: Counterparty | null;
  onSelect: (item: Counterparty | null) => void;
  label?: string;
}

export function CounterpartySelector({
  kind,
  selected,
  onSelect,
  label,
}: CounterpartySelectorProps) {
  const [query, setQuery] = useState('');
  const trimmed = query.trim();
  const modeCopy = kind === 'customer' ? UI_COPY.customers : UI_COPY.suppliers;

  const listQuery = useQuery({
    queryKey: ['counterparties', 'selector', kind, trimmed],
    queryFn: () =>
      fetchCounterparties({
        role: kind,
        q: trimmed || undefined,
        activeOnly: true,
        limit: 8,
      }),
  });

  const options = listQuery.data?.items ?? [];

  return (
    <div className="space-y-2">
      {label ? <Label htmlFor={`selector-${kind}`}>{label}</Label> : null}

      {selected ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-foreground">{selected.legalName}</p>
            <p className="font-mono text-xs text-muted-foreground tabular-nums">
              {DOCUMENT_TYPE_LABELS[selected.documentType]} {selected.documentNumber}
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => onSelect(null)}>
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Cambiar</span>
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id={`selector-${kind}`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={modeCopy.selectorPlaceholder}
              className="pl-9"
            />
          </div>

          {options.length > 0 ? (
            <ul className="divide-y divide-border rounded-lg border border-border bg-card">
              {options.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onSelect(item)}
                    className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {item.legalName}
                      </p>
                      <p className="font-mono text-xs text-muted-foreground tabular-nums">
                        {DOCUMENT_TYPE_LABELS[item.documentType]} {item.documentNumber}
                      </p>
                    </div>
                    <Badge variant="neutral">
                      {item.paymentTermsDays > 0
                        ? `${item.paymentTermsDays} ${UI_COPY.directoryShared.daysTermsSuffix}`
                        : UI_COPY.directoryShared.cashTermsBadge}
                    </Badge>
                  </button>
                </li>
              ))}
            </ul>
          ) : trimmed.length > 0 && !listQuery.isLoading ? (
            <p className="text-xs text-muted-foreground">
              {modeCopy.noResultsPrefix} “{trimmed}”.
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}
