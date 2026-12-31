import type { ReportDataResponse } from '@gestion-comercial/contract';
import type { PdfReportSpec } from '../pdf-exporter.service.js';
import { formatLimaTimestamp, formatMoneyDisplay } from '../reports-labels.js';

const AGING_BUCKET_LABELS: Record<string, string> = {
  '0-30': '0 a 30 días',
  '31-60': '31 a 60 días',
  '61-90': '61 a 90 días',
  '90+': 'Más de 90 días',
};

function periodText(from: string, to: string): string {
  return from === to ? from : `${from} al ${to}`;
}

export function mapReportToPdf(report: ReportDataResponse): PdfReportSpec {
  const period = periodText(report.from, report.to);
  const generatedAtLabel = formatLimaTimestamp(report.generatedAt);

  switch (report.reportType) {
    case 'cash-today':
      return {
        title: report.title,
        subtitle: report.subtitle,
        organizationName: report.organizationName,
        organizationRuc: report.organizationRuc,
        periodLabel: period,
        generatedAtLabel,
        summaryItems: [
          { label: 'Entradas de caja (PEN)', value: formatMoneyDisplay('PEN', report.totalInPen) },
          { label: 'Salidas de caja (PEN)', value: formatMoneyDisplay('PEN', report.totalOutPen) },
          {
            label: 'Saldo en caja al corte (PEN)',
            value:
              report.closingBalancePen !== null
                ? formatMoneyDisplay('PEN', report.closingBalancePen)
                : 'Sin registros',
          },
          ...(report.hasUsdActivity
            ? [
                {
                  label: 'Saldo en caja al corte (USD)',
                  value:
                    report.closingBalanceUsd !== null
                      ? formatMoneyDisplay('USD', report.closingBalanceUsd)
                      : 'Sin registros',
                },
              ]
            : []),
        ],
        sections: [
          {
            title: 'Sesiones de caja del periodo',
            columns: [
              { header: 'Caja', flex: 1.8 },
              { header: 'Estado', flex: 1 },
              { header: 'Apertura', flex: 1.2, align: 'right' },
              { header: 'Debería tener', flex: 1.3, align: 'right' },
              { header: 'Contado', flex: 1.2, align: 'right' },
              { header: 'Diferencia', flex: 1.2, align: 'right' },
            ],
            rows: report.sessions.map((s) => [
              s.accountName,
              s.status === 'open' ? 'Abierta' : 'Cerrada',
              formatMoneyDisplay(s.currency, s.openingAmount),
              formatMoneyDisplay(s.currency, s.expectedAmount),
              s.countedAmount ? formatMoneyDisplay(s.currency, s.countedAmount) : '—',
              s.differenceAmount ? formatMoneyDisplay(s.currency, s.differenceAmount) : '—',
            ]),
            emptyMessage: 'No hubo sesiones de caja abiertas o cerradas en este periodo.',
          },
          {
            title: 'Movimientos de caja',
            columns: [
              { header: 'Fecha', flex: 1.1 },
              { header: 'Tipo', flex: 0.9 },
              { header: 'Medio', flex: 1.1 },
              { header: 'Persona', flex: 1.5 },
              { header: 'Detalle', flex: 2.5 },
              { header: 'Monto', flex: 1.2, align: 'right' },
            ],
            rows: report.movements.map((m) => [
              m.businessDate,
              m.directionLabel,
              m.methodLabel,
              m.actorName,
              m.description,
              formatMoneyDisplay(m.currency, m.amount),
            ]),
            emptyMessage: 'No se registraron movimientos en caja durante este periodo.',
          },
        ],
      };

    case 'cash-flow':
      return {
        title: report.title,
        subtitle: report.subtitle,
        organizationName: report.organizationName,
        organizationRuc: report.organizationRuc,
        periodLabel: period,
        generatedAtLabel,
        summaryItems: [
          { label: 'Entradas (PEN)', value: formatMoneyDisplay('PEN', report.totalInPen) },
          { label: 'Salidas (PEN)', value: formatMoneyDisplay('PEN', report.totalOutPen) },
          { label: 'Flujo neto (PEN)', value: formatMoneyDisplay('PEN', report.netFlowPen) },
        ],
        sections: [
          {
            title: 'Resumen por cuenta',
            columns: [
              { header: 'Cuenta', flex: 2 },
              { header: 'Tipo', flex: 1.1 },
              { header: 'Inicio', flex: 1.3, align: 'right' },
              { header: 'Entradas', flex: 1.3, align: 'right' },
              { header: 'Salidas', flex: 1.3, align: 'right' },
              { header: 'Cierre', flex: 1.3, align: 'right' },
            ],
            rows: report.accounts.map((a) => [
              a.accountName,
              a.kindLabel,
              formatMoneyDisplay(a.currency, a.openingPeriodBalance),
              formatMoneyDisplay(a.currency, a.totalIn),
              formatMoneyDisplay(a.currency, a.totalOut),
              formatMoneyDisplay(a.currency, a.closingPeriodBalance),
            ]),
            emptyMessage: 'No hay cuentas activas registradas.',
          },
          {
            title: 'Últimos movimientos del periodo',
            columns: [
              { header: 'Fecha', flex: 1.1 },
              { header: 'Cuenta', flex: 1.6 },
              { header: 'Tipo', flex: 0.9 },
              { header: 'Detalle', flex: 2.6 },
              { header: 'Monto', flex: 1.3, align: 'right' },
            ],
            rows: report.movements
              .slice(0, 60)
              .map((m) => [
                m.businessDate,
                m.accountName,
                m.directionLabel,
                m.description,
                formatMoneyDisplay(m.currency, m.amount),
              ]),
            emptyMessage: 'No hubo movimientos en las fechas elegidas.',
          },
        ],
      };

    case 'receivables-aging':
    case 'payables-aging': {
      const partyLabel = report.reportType === 'receivables-aging' ? 'Cliente' : 'Proveedor';
      return {
        title: report.title,
        subtitle: report.subtitle,
        organizationName: report.organizationName,
        organizationRuc: report.organizationRuc,
        periodLabel: `${period} (corte ${report.asOfDate})`,
        generatedAtLabel,
        summaryItems: [
          { label: 'Total pendiente', value: formatMoneyDisplay('PEN', report.totalPendingPen) },
          { label: 'Por vencer', value: formatMoneyDisplay('PEN', report.currentPen) },
          {
            label: 'Vencido',
            value: formatMoneyDisplay('PEN', report.overduePen),
            hint: `${report.overdueCount} cuotas vencidas`,
          },
        ],
        sections: [
          {
            title: 'Antigüedad por tramos',
            columns: [
              { header: 'Tramo', flex: 2 },
              { header: 'Cuotas', flex: 1, align: 'right' },
              { header: 'Monto pendiente', flex: 1.8, align: 'right' },
            ],
            rows: report.buckets.map((b) => [
              AGING_BUCKET_LABELS[b.bucket] ?? b.bucket,
              String(b.count),
              formatMoneyDisplay('PEN', b.amountPen),
            ]),
          },
          {
            title: `Pendiente por ${partyLabel.toLowerCase()}`,
            columns: [
              { header: partyLabel, flex: 2.3 },
              { header: 'Por vencer', flex: 1.2, align: 'right' },
              { header: '0-30 d', flex: 1.1, align: 'right' },
              { header: '31-60 d', flex: 1.1, align: 'right' },
              { header: '61-90 d', flex: 1.1, align: 'right' },
              { header: '90+ d', flex: 1.1, align: 'right' },
              { header: 'Total', flex: 1.3, align: 'right' },
            ],
            rows: report.byParty.map((p) => [
              p.partyName,
              formatMoneyDisplay('PEN', p.currentPen),
              formatMoneyDisplay('PEN', p.bucket0To30Pen),
              formatMoneyDisplay('PEN', p.bucket31To60Pen),
              formatMoneyDisplay('PEN', p.bucket61To90Pen),
              formatMoneyDisplay('PEN', p.bucket90PlusPen),
              formatMoneyDisplay('PEN', p.totalPendingPen),
            ]),
            emptyMessage: 'No hay saldos pendientes al corte.',
          },
        ],
      };
    }

    case 'sales-period':
      return {
        title: report.title,
        subtitle: report.subtitle,
        organizationName: report.organizationName,
        organizationRuc: report.organizationRuc,
        periodLabel: period,
        generatedAtLabel,
        summaryItems: [
          {
            label: 'Total vendido',
            value: formatMoneyDisplay('PEN', report.totalPen),
            hint: `${report.salesCount} comprobantes`,
          },
          { label: 'Cobrado', value: formatMoneyDisplay('PEN', report.collectedPen) },
          { label: 'Por cobrar', value: formatMoneyDisplay('PEN', report.pendingPen) },
        ],
        sections: [
          {
            title: 'Resumen por cliente',
            columns: [
              { header: 'Cliente', flex: 2.5 },
              { header: 'Cant.', flex: 0.7, align: 'right' },
              { header: 'Total', flex: 1.3, align: 'right' },
              { header: 'Cobrado', flex: 1.3, align: 'right' },
              { header: 'Por cobrar', flex: 1.3, align: 'right' },
            ],
            rows: report.byCustomer.map((c) => [
              c.customerName,
              String(c.salesCount),
              formatMoneyDisplay('PEN', c.totalPen),
              formatMoneyDisplay('PEN', c.collectedPen),
              formatMoneyDisplay('PEN', c.pendingPen),
            ]),
            emptyMessage: 'No se registraron ventas en este periodo.',
          },
        ],
      };

    case 'purchases-period':
      return {
        title: report.title,
        subtitle: report.subtitle,
        organizationName: report.organizationName,
        organizationRuc: report.organizationRuc,
        periodLabel: period,
        generatedAtLabel,
        summaryItems: [
          {
            label: 'Total comprado',
            value: formatMoneyDisplay('PEN', report.totalPen),
            hint: `${report.purchasesCount} comprobantes`,
          },
          {
            label: 'IGV válido para descontar',
            value: formatMoneyDisplay('PEN', report.deductibleIgvPen),
          },
          { label: 'Por pagar', value: formatMoneyDisplay('PEN', report.pendingPen) },
        ],
        sections: [
          {
            title: 'Resumen por proveedor',
            columns: [
              { header: 'Proveedor', flex: 2.5 },
              { header: 'Cant.', flex: 0.7, align: 'right' },
              { header: 'Total', flex: 1.3, align: 'right' },
              { header: 'IGV válido', flex: 1.3, align: 'right' },
              { header: 'Por pagar', flex: 1.3, align: 'right' },
            ],
            rows: report.bySupplier.map((s) => [
              s.supplierName,
              String(s.purchasesCount),
              formatMoneyDisplay('PEN', s.totalPen),
              formatMoneyDisplay('PEN', s.deductibleIgvPen),
              formatMoneyDisplay('PEN', s.pendingPen),
            ]),
            emptyMessage: 'No se registraron compras en este periodo.',
          },
        ],
      };

    case 'igv-monthly':
      return {
        title: report.title,
        subtitle: report.subtitle,
        organizationName: report.organizationName,
        organizationRuc: report.organizationRuc,
        periodLabel: period,
        generatedAtLabel,
        summaryItems: [
          {
            label: 'IGV de ventas',
            value: formatMoneyDisplay('PEN', report.salesIgvPen),
            hint: `${report.salesCount} comprobantes`,
          },
          {
            label: 'IGV compras válidas',
            value: formatMoneyDisplay('PEN', report.purchasesValidIgvPen),
            hint: `${report.deductiblePurchasesCount} comprobantes`,
          },
          {
            label: report.status === 'in_favor' ? 'Saldo a favor' : 'IGV a pagar a SUNAT',
            value: formatMoneyDisplay(
              'PEN',
              report.status === 'in_favor' ? report.favorBalancePen : report.amountToPayPen,
            ),
          },
        ],
        sections: [
          {
            title: 'Detalle de comprobantes del periodo',
            columns: [
              { header: 'Tipo', flex: 1 },
              { header: 'Fecha', flex: 1.1 },
              { header: 'Comprobante', flex: 1.7 },
              { header: 'Cliente / Proveedor', flex: 2.2 },
              { header: 'IGV', flex: 1.1, align: 'right' },
              { header: 'Aplica', flex: 1.5 },
            ],
            rows: report.documents
              .slice(0, 80)
              .map((doc) => [
                doc.kindLabel,
                doc.issueDate,
                doc.voucherLabel,
                doc.partyName,
                formatMoneyDisplay('PEN', doc.igvPen),
                doc.appliesToBalanceLabel,
              ]),
            emptyMessage: 'No hubo ventas ni compras registradas en este periodo.',
          },
        ],
        notes: [
          `Compras que no descuentan IGV en este periodo: ${formatMoneyDisplay('PEN', report.purchasesNonDeductibleIgvPen)} (${report.nonDeductiblePurchasesCount} comprobantes).`,
        ],
      };

    case 'rent-advance':
      return {
        title: report.title,
        subtitle: report.subtitle,
        organizationName: report.organizationName,
        organizationRuc: report.organizationRuc,
        periodLabel: period,
        generatedAtLabel,
        summaryItems: [
          {
            label: 'Ingresos netos del periodo',
            value: formatMoneyDisplay('PEN', report.periodNetIncomePen),
            hint: `${report.salesCount} ventas`,
          },
          {
            label: 'Tasa aplicable',
            value: report.appliedRatePercent,
            hint: report.exceedsLimit
              ? `Superó ${report.uitLimit} UIT en ${report.fiscalYear}`
              : `Dentro de ${report.uitLimit} UIT`,
          },
          {
            label: 'Pago a cuenta estimado',
            value: formatMoneyDisplay('PEN', report.advancePaymentPen),
          },
        ],
        sections: [
          {
            title: 'Cálculo según UIT vigente y tope MYPE',
            columns: [
              { header: 'Concepto', flex: 3 },
              { header: 'Valor', flex: 1.6, align: 'right' },
            ],
            rows: [
              ['Régimen tributario', report.taxRegimeLabel],
              ['UIT vigente aplicada', formatMoneyDisplay('PEN', report.uitValuePen)],
              [
                `Tope anual (${report.uitLimit} UIT)`,
                formatMoneyDisplay('PEN', report.thresholdPen),
              ],
              [
                `Ingresos acumulados ${report.fiscalYear} (hasta ${report.to})`,
                formatMoneyDisplay('PEN', report.annualNetIncomePen),
              ],
              ['Ingresos netos del periodo', formatMoneyDisplay('PEN', report.periodNetIncomePen)],
              ['Tasa aplicada', report.appliedRatePercent],
              ['Pago a cuenta estimado', formatMoneyDisplay('PEN', report.advancePaymentPen)],
            ],
          },
        ],
        notes: [report.uitLegalReference, report.legalNote],
      };

    case 'income-statement':
      return {
        title: report.title,
        subtitle: report.subtitle,
        organizationName: report.organizationName,
        organizationRuc: report.organizationRuc,
        periodLabel: period,
        generatedAtLabel,
        summaryItems: [
          {
            label: 'Ventas netas (sin IGV)',
            value: formatMoneyDisplay('PEN', report.salesNetPen),
            hint: `${report.salesCount} ventas`,
          },
          {
            label: 'Compras y gastos',
            value: formatMoneyDisplay('PEN', report.purchasesNetPen),
            hint: `${report.purchasesCount} compras · ${report.expensesCount} gastos directos`,
          },
          {
            label:
              report.resultStatus === 'loss'
                ? 'Resultado negativo estimado'
                : 'Resultado neto estimado',
            value: formatMoneyDisplay('PEN', report.netResultPen),
          },
        ],
        sections: [
          {
            title: 'Resumen de ingresos, compras y gastos',
            columns: [
              { header: 'Concepto', flex: 3 },
              { header: 'Importe (S/)', flex: 1.5, align: 'right' },
            ],
            rows: [
              [
                '(+) Ventas netas del periodo (sin IGV)',
                formatMoneyDisplay('PEN', report.salesNetPen),
              ],
              [
                '(-) Compras netas del periodo (sin IGV)',
                formatMoneyDisplay('PEN', report.purchasesNetPen),
              ],
              ['(=) Margen bruto estimado', formatMoneyDisplay('PEN', report.grossMarginPen)],
              [
                '(-) Gastos y salidas directas registradas',
                formatMoneyDisplay('PEN', report.operatingExpensesPen),
              ],
              ['(=) Resultado neto estimado', formatMoneyDisplay('PEN', report.netResultPen)],
            ],
          },
          {
            title: 'Detalle de gastos y salidas directas',
            columns: [
              { header: 'Fecha', flex: 1.1 },
              { header: 'Cuenta', flex: 1.8 },
              { header: 'Descripción', flex: 3 },
              { header: 'Monto', flex: 1.2, align: 'right' },
            ],
            rows: report.expenseItems.map((e) => [
              e.businessDate,
              e.accountName,
              e.description,
              formatMoneyDisplay('PEN', e.amountPen),
            ]),
            emptyMessage: 'No hubo gastos ni salidas directas registradas en este periodo.',
          },
        ],
      };
  }
}
