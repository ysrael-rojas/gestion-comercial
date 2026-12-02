'use client';

import { UI_COPY } from '@gestion-comercial/copy';
import { Alert, Badge, Button, Card } from '@gestion-comercial/ui-web';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { type ConfigAuditLogItem, fetchAuditLog, revertAuditLogItem } from '../../lib/api';

const ENTITY_LABELS: Record<string, string> = {
  organization: 'Mi empresa',
  account: 'Cuenta o caja',
  voucher_series: 'Serie de comprobante',
  tax_rate: 'Tasa de IGV',
  legal_threshold: 'Tope legal',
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
};

function formatChangeSummary(item: ConfigAuditLogItem): string[] {
  const after = asRecord(item.changes.after);
  const before = asRecord(item.changes.before);
  if (!after) {
    return [];
  }

  return Object.entries(after).map(([key, afterVal]) => {
    const label = FIELD_LABELS[key] ?? key;
    const afterText = formatPrimitive(afterVal);
    if (before && key in before) {
      const beforeText = formatPrimitive(before[key]);
      return `${label}: ${beforeText} → ${afterText}`;
    }
    return `${label}: ${afterText}`;
  });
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
}

export function RecentChangesPanel({ entityType, readOnly }: RecentChangesPanelProps) {
  const queryClient = useQueryClient();
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [revertingId, setRevertingId] = useState<string | null>(null);

  const auditQuery = useQuery({
    queryKey: ['config', 'audit-log', entityType ?? 'all'],
    queryFn: () => fetchAuditLog({ entityType, limit: 15 }),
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

  return (
    <Card className="space-y-4">
      <div className="flex items-start gap-2.5">
        <History className="mt-0.5 h-5 w-5 shrink-0 text-slate-800" aria-hidden="true" />
        <div className="space-y-0.5">
          <h2 className="text-lg font-bold text-slate-900">{UI_COPY.config.audit.title}</h2>
          <p className="text-sm text-slate-700">{UI_COPY.config.audit.subtitle}</p>
        </div>
      </div>

      {feedback ? <Alert tone={feedback.tone}>{feedback.message}</Alert> : null}

      {auditQuery.isLoading ? (
        <p className="text-sm text-slate-700">Cargando cambios recientes...</p>
      ) : auditQuery.error ? (
        <Alert tone="error">No pudimos cargar el historial de cambios.</Alert>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-sm text-slate-700">
          {UI_COPY.config.audit.empty}
        </p>
      ) : (
        <ul className="divide-y divide-slate-200">
          {items.map((item) => {
            const summaryLines = formatChangeSummary(item);
            const actionLabel = UI_COPY.config.audit.actionLabels[item.action];
            const entityLabel = ENTITY_LABELS[item.entityType] ?? item.entityType;
            const isRevertingThis = revertingId === item.id && revertMutation.isPending;

            return (
              <li
                key={item.id}
                className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={item.action === 'revert' ? 'warning' : 'neutral'}>
                      {actionLabel}
                    </Badge>
                    <span className="text-sm font-semibold text-slate-900">{entityLabel}</span>
                    <span className="text-xs text-slate-600">
                      por {item.changedByName} ·{' '}
                      {new Date(item.changedAt).toLocaleString('es-PE', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </span>
                  </div>

                  {summaryLines.length > 0 ? (
                    <ul className="space-y-0.5 text-sm text-slate-800">
                      {summaryLines.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  ) : null}

                  {item.reason ? (
                    <p className="text-xs text-slate-700">
                      <span className="font-semibold">Motivo:</span> {item.reason}
                    </p>
                  ) : null}
                </div>

                {!readOnly && item.canRevert ? (
                  <Button
                    variant="outline"
                    onClick={() => revertMutation.mutate(item.id)}
                    disabled={revertMutation.isPending}
                    className="shrink-0 text-sm"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {isRevertingThis
                        ? UI_COPY.config.audit.undoingButton
                        : UI_COPY.config.audit.undoButton}
                    </span>
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
