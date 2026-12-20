'use client';

import { ROLE_LABELS, UI_COPY } from '@gestion-comercial/copy';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  type ColumnDef,
  DataTable,
  Separator,
} from '@gestion-comercial/ui-web';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, History, RotateCcw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { type ConfigAuditLogItem, fetchAuditLog, revertAuditLogItem } from '../../lib/api';

const ENTITY_LABELS: Record<string, string> = {
  organization: 'Mi empresa',
  account: 'Cuenta o caja',
  voucher_series: 'Serie de comprobante',
  tax_rate: 'Tasa de IGV',
  legal_threshold: 'Tope legal',
  payment_method_configs: 'Formas de pago',
  user_membership: 'Usuario y perfil',
  setup: 'Asistente de primera vez',
};

const FIELD_LABELS: Record<string, string> = {
  legalName: 'Razón social',
  tradeName: 'Nombre comercial',
  ruc: 'RUC',
  taxRegime: 'Régimen tributario',
  establishmentCode: 'Establecimiento',
  economicActivity: 'Actividad económica',
  address: 'Dirección',
  phone: 'Teléfono',
  email: 'Correo',
  defaultVoucherType: 'Comprobante predeterminado',
  kind: 'Tipo',
  name: 'Nombre',
  bankName: 'Banco',
  accountNumber: 'Número de cuenta',
  cci: 'CCI',
  currency: 'Moneda',
  openingBalance: 'Saldo inicial',
  isActive: 'Activa',
  series: 'Serie',
  voucherType: 'Tipo de comprobante',
  numberingMode: 'Modo de numeración',
  startingCorrelativo: 'Número inicial',
  lastUsedCorrelativo: 'Último número usado',
  validFrom: 'Vigente desde',
  validTo: 'Cerrada el',
  isDefault: 'Predeterminada',
  externalSystem: 'Sistema externo',
  rate: 'Tasa',
  amount: 'Monto',
  role: 'Perfil',
  isSetupComplete: 'Configuración inicial',
};

function formatChangeSummary(item: ConfigAuditLogItem): string[] {
  if (Array.isArray(item.changes.after)) {
    const enabledCount = item.changes.after.filter(
      (entry) =>
        typeof entry === 'object' &&
        entry !== null &&
        'isEnabled' in entry &&
        entry.isEnabled === true,
    ).length;
    return [`Formas de pago activas: ${enabledCount}`];
  }

  const after = asRecord(item.changes.after);
  const before = asRecord(item.changes.before);
  if (!after) {
    return [];
  }

  return Object.entries(after).map(([key, afterVal]) => {
    const label = FIELD_LABELS[key] ?? key;
    const afterText = formatFieldValue(key, afterVal);
    if (before && key in before) {
      const beforeText = formatFieldValue(key, before[key]);
      return `${label}: ${beforeText} → ${afterText}`;
    }
    return `${label}: ${afterText}`;
  });
}

function formatFieldValue(key: string, value: unknown): string {
  if (key === 'role' && typeof value === 'string' && value in ROLE_LABELS) {
    return ROLE_LABELS[value as keyof typeof ROLE_LABELS];
  }
  return formatPrimitive(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function formatPrimitive(value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return 'vacío';
  }
  if (typeof value === 'boolean') {
    return value ? 'Sí' : 'No';
  }
  return String(value);
}

interface RecentChangesPanelProps {
  entityType?: string;
  readOnly: boolean;
  defaultOpen?: boolean;
}

export function RecentChangesPanel({
  entityType,
  readOnly,
  defaultOpen = false,
}: RecentChangesPanelProps) {
  const queryClient = useQueryClient();
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [revertingId, setRevertingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const auditQuery = useQuery({
    queryKey: ['config', 'audit-log', entityType ?? 'all', page, pageSize],
    placeholderData: keepPreviousData,
    enabled: isOpen,
    queryFn: () => fetchAuditLog({ entityType, limit: pageSize, page }),
  });

  const revertMutation = useMutation({
    mutationFn: async (auditId: string) => {
      setRevertingId(auditId);
      return revertAuditLogItem(auditId, 'Deshecho desde Cambios recientes');
    },
    onSuccess: async () => {
      setFeedback({ tone: 'success', message: UI_COPY.config.audit.undoSuccess });
      setRevertingId(null);
      await queryClient.invalidateQueries({ queryKey: ['config'] });
    },
    onError: (err) => {
      setRevertingId(null);
      setFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'No pudimos deshacer este cambio.',
      });
    },
  });

  const items = auditQuery.data?.items ?? [];
  const totalCount = auditQuery.data?.totalCount ?? 0;

  const columns = useMemo<ColumnDef<ConfigAuditLogItem, unknown>[]>(() => {
    const base: ColumnDef<ConfigAuditLogItem, unknown>[] = [
      {
        id: 'changedAt',
        accessorKey: 'changedAt',
        enableSorting: false,
        meta: { label: 'Fecha', hideable: false },
        header: 'Fecha',
        cell: ({ row }) => (
          <div className="space-y-0.5 text-xs">
            <p className="font-mono font-medium text-foreground tabular-nums">
              {new Date(row.original.changedAt).toLocaleString('es-PE', {
                dateStyle: 'short',
                timeStyle: 'short',
              })}
            </p>
            <p className="text-muted-foreground">{row.original.changedByName}</p>
          </div>
        ),
      },
      {
        id: 'action',
        accessorKey: 'action',
        enableSorting: false,
        meta: { label: 'Acción' },
        header: 'Acción',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="space-y-1">
              <Badge variant={item.action === 'revert' ? 'warning' : 'neutral'}>
                {UI_COPY.config.audit.actionLabels[item.action]}
              </Badge>
              <p className="text-xs font-semibold text-foreground">
                {ENTITY_LABELS[item.entityType] ?? item.entityType}
              </p>
            </div>
          );
        },
      },
      {
        id: 'detail',
        enableSorting: false,
        meta: { label: 'Detalle', cellClassName: 'whitespace-normal' },
        header: 'Detalle',
        cell: ({ row }) => {
          const item = row.original;
          const summaryLines = formatChangeSummary(item);
          return (
            <div className="space-y-1">
              {summaryLines.length > 0 ? (
                <ul className="space-y-0.5 text-xs text-foreground">
                  {summaryLines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : null}
              {item.reason ? (
                <p className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">Motivo:</span> {item.reason}
                </p>
              ) : null}
            </div>
          );
        },
      },
    ];

    if (!readOnly) {
      base.push({
        id: 'actions',
        enableSorting: false,
        meta: { label: 'Acciones', align: 'right', hideable: false },
        header: 'Acciones',
        cell: ({ row }) => {
          const item = row.original;
          if (!item.canRevert) return null;
          const isRevertingThis = revertingId === item.id && revertMutation.isPending;
          return (
            <Button
              variant="outline"
              size="sm"
              onClick={() => revertMutation.mutate(item.id)}
              disabled={revertMutation.isPending}
              className="shrink-0 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {isRevertingThis
                  ? UI_COPY.config.audit.undoingButton
                  : UI_COPY.config.audit.undoButton}
              </span>
            </Button>
          );
        },
      });
    }

    return base;
  }, [readOnly, revertMutation, revertingId]);

  return (
    <Card className="space-y-4">
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-row items-start gap-3">
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <History className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="space-y-1">
            <CardTitle className="text-lg">
              <h2>{UI_COPY.config.audit.title}</h2>
            </CardTitle>
            <CardDescription>{UI_COPY.config.audit.subtitle}</CardDescription>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          data-testid="toggle-recent-changes-button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((prev) => !prev)}
          className="w-full shrink-0 sm:w-auto"
        >
          {isOpen ? (
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{isOpen ? UI_COPY.config.audit.hideButton : UI_COPY.config.audit.showButton}</span>
        </Button>
      </CardHeader>

      {isOpen ? (
        <>
          <Separator />

          <CardContent className="space-y-4">
            {feedback ? <Alert tone={feedback.tone}>{feedback.message}</Alert> : null}

            <DataTable
              tableId={`config-audit-${entityType ?? 'all'}`}
              columns={columns}
              data={items}
              getRowId={(row) => row.id}
              manualPagination
              page={page}
              pageSize={pageSize}
              totalCount={totalCount}
              onPageChange={setPage}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
              isLoading={auditQuery.isLoading}
              isFetching={auditQuery.isFetching}
              errorMessage={auditQuery.error ? 'No pudimos cargar el historial de cambios.' : null}
              emptyTitle={UI_COPY.config.audit.empty}
              labels={UI_COPY.dataTable}
            />
          </CardContent>
        </>
      ) : null}
    </Card>
  );
}
