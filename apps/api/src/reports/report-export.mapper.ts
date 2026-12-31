import type { ReportDataResponse } from '@gestion-comercial/contract';
import type { SpreadsheetWorkbookSpec } from './excel-exporter.adapter.js';
import type { PdfReportSpec } from './pdf-exporter.service.js';
import { formatLimaTimestamp, formatMoneyDisplay } from './reports-labels.js';

const AGING_BUCKET_LABELS: Record<string, string> = {
  '0-30': '0 a 30 días',
  '31-60': '31 a 60 días',
  '61-90': '61 a 90 días',
  '90+': 'Más de 90 días',
};

function toNumber(amount: string): number {
  return Number.parseFloat(amount);
}

function periodText(from: string, to: string): string {
  return from === to ? from : `${from} al ${to}`;
}

export function mapReportToSpreadsheet(report: ReportDataResponse): SpreadsheetWorkbookSpec {
  const period = periodText(report.from, report.to);
  const subtitle = `${report.organizationName} (RUC ${report.organizationRuc}) · Periodo: ${period}`;

  switch (report.reportType) {
    case 'cash-today':
      return {
        creator: report.organizationName,
        sheets: [
          {
            name: 'Caja',
            title: report.title,
            subtitle,
            columns: [
              { key: 'fecha', header: 'Fecha', width: 14 },
              { key: 'hora', header: 'Hora Lima', width: 18 },
              { key: 'caja', header: 'Caja', width: 20 },
              { key: 'moneda', header: 'Moneda', width: 10 },
              { key: 'tipo', header: 'Tipo', width: 12 },
              { key: 'medio', header: 'Medio', width: 18 },
              { key: 'persona', header: 'Registrado por', width: 22 },
              { key: 'detalle', header: 'Detalle', width: 34 },
              { key: 'monto', header: 'Monto', width: 16, align: 'right', numFmt: '#,##0.00' },
            ],
            rows: report.movements.map((m) => ({
              fecha: m.businessDate,
              hora: formatLimaTimestamp(m.occurredAt),
              caja: m.accountName,
              moneda: m.currency,
              tipo: m.directionLabel,
              medio: m.methodLabel,
              persona: m.actorName,
              detalle: m.description,
              monto: toNumber(m.amount),
            })),
            totalsRow: {
              fecha: 'Totales (PEN)',
              detalle: report.hasUsdActivity
                ? `PEN: +${formatMoneyDisplay('PEN', report.totalInPen)} / -${formatMoneyDisplay('PEN', report.totalOutPen)} · USD: +${formatMoneyDisplay('USD', report.totalInUsd)} / -${formatMoneyDisplay('USD', report.totalOutUsd)}`
                : `Entró ${formatMoneyDisplay('PEN', report.totalInPen)} · Salió ${formatMoneyDisplay('PEN', report.totalOutPen)}`,
              monto: toNumber(report.netChangePen),
            },
          },
        ],
      };

    case 'cash-flow':
      return {
        creator: report.organizationName,
        sheets: [
          {
            name: 'Resumen por cuenta',
            title: report.title,
            subtitle,
            columns: [
              { key: 'cuenta', header: 'Cuenta', width: 24 },
              { key: 'tipo', header: 'Tipo', width: 16 },
              { key: 'moneda', header: 'Moneda', width: 10 },
              {
                key: 'inicial',
                header: 'Saldo al inicio',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              {
                key: 'entradas',
                header: 'Entradas',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              { key: 'salidas', header: 'Salidas', width: 16, align: 'right', numFmt: '#,##0.00' },
              {
                key: 'flujoNeto',
                header: 'Flujo neto',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              {
                key: 'cierre',
                header: 'Saldo al cierre',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
            ],
            rows: report.accounts.map((a) => ({
              cuenta: a.accountName,
              tipo: a.kindLabel,
              moneda: a.currency,
              inicial: toNumber(a.openingPeriodBalance),
              entradas: toNumber(a.totalIn),
              salidas: toNumber(a.totalOut),
              flujoNeto: toNumber(a.netFlow),
              cierre: toNumber(a.closingPeriodBalance),
            })),
            totalsRow: {
              cuenta: 'Total Soles (PEN)',
              moneda: 'PEN',
              entradas: toNumber(report.totalInPen),
              salidas: toNumber(report.totalOutPen),
              flujoNeto: toNumber(report.netFlowPen),
            },
          },
          {
            name: 'Movimientos',
            title: `${report.title} — Detalle`,
            subtitle,
            columns: [
              { key: 'fecha', header: 'Fecha', width: 14 },
              { key: 'cuenta', header: 'Cuenta', width: 22 },
              { key: 'moneda', header: 'Moneda', width: 10 },
              { key: 'tipo', header: 'Tipo', width: 12 },
              { key: 'medio', header: 'Medio', width: 18 },
              { key: 'persona', header: 'Registrado por', width: 22 },
              { key: 'detalle', header: 'Detalle', width: 34 },
              { key: 'monto', header: 'Monto', width: 16, align: 'right', numFmt: '#,##0.00' },
            ],
            rows: report.movements.map((m) => ({
              fecha: m.businessDate,
              cuenta: m.accountName,
              moneda: m.currency,
              tipo: m.directionLabel,
              medio: m.methodLabel,
              persona: m.actorName,
              detalle: m.description,
              monto: toNumber(m.amount),
            })),
          },
        ],
      };

    case 'receivables-aging':
    case 'payables-aging': {
      const partyLabel = report.reportType === 'receivables-aging' ? 'Cliente' : 'Proveedor';
      return {
        creator: report.organizationName,
        sheets: [
          {
            name: `Resumen por ${partyLabel}`,
            title: report.title,
            subtitle: `${subtitle} · Corte: ${report.asOfDate}`,
            columns: [
              { key: 'nombre', header: partyLabel, width: 28 },
              { key: 'docTipo', header: 'Documento', width: 14 },
              { key: 'docNumero', header: 'Número', width: 16 },
              {
                key: 'porVencer',
                header: 'Por vencer (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              {
                key: 'vencido',
                header: 'Vencido (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              {
                key: 'b030',
                header: '0 a 30 días (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              {
                key: 'b3160',
                header: '31 a 60 días (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              {
                key: 'b6190',
                header: '61 a 90 días (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              {
                key: 'b90plus',
                header: 'Más de 90 días (S/)',
                width: 18,
                align: 'right',
                numFmt: '#,##0.00',
              },
              {
                key: 'total',
                header: 'Total pendiente (S/)',
                width: 18,
                align: 'right',
                numFmt: '#,##0.00',
              },
            ],
            rows: report.byParty.map((p) => ({
              nombre: p.partyName,
              docTipo: p.documentLabel,
              docNumero: p.documentNumber,
              porVencer: toNumber(p.currentPen),
              vencido: toNumber(p.overduePen),
              b030: toNumber(p.bucket0To30Pen),
              b3160: toNumber(p.bucket31To60Pen),
              b6190: toNumber(p.bucket61To90Pen),
              b90plus: toNumber(p.bucket90PlusPen),
              total: toNumber(p.totalPendingPen),
            })),
            totalsRow: {
              nombre: 'Total',
              porVencer: toNumber(report.currentPen),
              vencido: toNumber(report.overduePen),
              b030: toNumber(report.buckets.find((b) => b.bucket === '0-30')?.amountPen ?? '0.00'),
              b3160: toNumber(
                report.buckets.find((b) => b.bucket === '31-60')?.amountPen ?? '0.00',
              ),
              b6190: toNumber(
                report.buckets.find((b) => b.bucket === '61-90')?.amountPen ?? '0.00',
              ),
              b90plus: toNumber(
                report.buckets.find((b) => b.bucket === '90+')?.amountPen ?? '0.00',
              ),
              total: toNumber(report.totalPendingPen),
            },
          },
          {
            name: 'Detalle de cuotas',
            title: `${report.title} — Detalle de documentos`,
            subtitle: `${subtitle} · Corte: ${report.asOfDate}`,
            columns: [
              { key: 'nombre', header: partyLabel, width: 26 },
              { key: 'comprobante', header: 'Comprobante', width: 22 },
              { key: 'emision', header: 'Emisión', width: 13 },
              { key: 'vencimiento', header: 'Vencimiento', width: 13 },
              { key: 'tramo', header: 'Antigüedad', width: 16 },
              { key: 'estado', header: 'Estado', width: 16 },
              { key: 'moneda', header: 'Moneda', width: 10 },
              { key: 'totalDoc', header: 'Cuota', width: 14, align: 'right', numFmt: '#,##0.00' },
              { key: 'abonado', header: 'Abonado', width: 14, align: 'right', numFmt: '#,##0.00' },
              {
                key: 'pendientePen',
                header: 'Falta (S/)',
                width: 15,
                align: 'right',
                numFmt: '#,##0.00',
              },
            ],
            rows: report.items.map((item) => ({
              nombre: item.partyName,
              comprobante: item.voucherLabel,
              emision: item.issueDate,
              vencimiento: item.dueDate,
              tramo: AGING_BUCKET_LABELS[item.bucket] ?? item.bucket,
              estado: item.statusLabel,
              moneda: item.currency,
              totalDoc: toNumber(item.expectedAmount),
              abonado: toNumber(item.paidAmount),
              pendientePen: toNumber(item.pendingPen),
            })),
          },
        ],
      };
    }

    case 'sales-period':
      return {
        creator: report.organizationName,
        sheets: [
          {
            name: 'Ventas por cliente',
            title: report.title,
            subtitle,
            columns: [
              { key: 'cliente', header: 'Cliente', width: 28 },
              { key: 'docTipo', header: 'Documento', width: 14 },
              { key: 'docNumero', header: 'Número', width: 16 },
              { key: 'cantidad', header: 'Comprobantes', width: 14, align: 'right' },
              {
                key: 'totalPen',
                header: 'Total (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              {
                key: 'cobradoPen',
                header: 'Cobrado (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              {
                key: 'pendientePen',
                header: 'Por cobrar (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
            ],
            rows: report.byCustomer.map((c) => ({
              cliente: c.customerName,
              docTipo: c.documentLabel,
              docNumero: c.documentNumber,
              cantidad: c.salesCount,
              totalPen: toNumber(c.totalPen),
              cobradoPen: toNumber(c.collectedPen),
              pendientePen: toNumber(c.pendingPen),
            })),
            totalsRow: {
              cliente: 'Totales',
              cantidad: report.salesCount,
              totalPen: toNumber(report.totalPen),
              cobradoPen: toNumber(report.collectedPen),
              pendientePen: toNumber(report.pendingPen),
            },
          },
          {
            name: 'Detalle de ventas',
            title: `${report.title} — Comprobantes`,
            subtitle,
            columns: [
              { key: 'fecha', header: 'Fecha', width: 13 },
              { key: 'comprobante', header: 'Comprobante', width: 22 },
              { key: 'cliente', header: 'Cliente', width: 28 },
              { key: 'docCliente', header: 'Doc. cliente', width: 16 },
              { key: 'moneda', header: 'Moneda', width: 10 },
              {
                key: 'subtotal',
                header: 'Base sin IGV',
                width: 15,
                align: 'right',
                numFmt: '#,##0.00',
              },
              { key: 'igv', header: 'IGV', width: 14, align: 'right', numFmt: '#,##0.00' },
              {
                key: 'totalPen',
                header: 'Total (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              { key: 'estado', header: 'Estado', width: 14 },
              { key: 'cobro', header: 'Cobro', width: 14 },
              { key: 'vendedor', header: 'Registrado por', width: 20 },
            ],
            rows: report.items.map((item) => ({
              fecha: item.issueDate,
              comprobante: item.voucherLabel,
              cliente: item.customerName,
              docCliente: item.customerDocument,
              moneda: item.currency,
              subtotal: toNumber(item.subtotal),
              igv: toNumber(item.igvAmount),
              totalPen: toNumber(item.totalPen),
              estado: item.statusLabel,
              cobro: item.paymentStatusLabel,
              vendedor: item.sellerName,
            })),
          },
        ],
      };

    case 'purchases-period':
      return {
        creator: report.organizationName,
        sheets: [
          {
            name: 'Compras por proveedor',
            title: report.title,
            subtitle,
            columns: [
              { key: 'proveedor', header: 'Proveedor', width: 28 },
              { key: 'docTipo', header: 'Documento', width: 14 },
              { key: 'docNumero', header: 'Número', width: 16 },
              { key: 'cantidad', header: 'Comprobantes', width: 14, align: 'right' },
              {
                key: 'totalPen',
                header: 'Total (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              {
                key: 'igvDescontable',
                header: 'IGV válido (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              {
                key: 'pagadoPen',
                header: 'Pagado (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              {
                key: 'pendientePen',
                header: 'Por pagar (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
            ],
            rows: report.bySupplier.map((s) => ({
              proveedor: s.supplierName,
              docTipo: s.documentLabel,
              docNumero: s.documentNumber,
              cantidad: s.purchasesCount,
              totalPen: toNumber(s.totalPen),
              igvDescontable: toNumber(s.deductibleIgvPen),
              pagadoPen: toNumber(s.paidPen),
              pendientePen: toNumber(s.pendingPen),
            })),
            totalsRow: {
              proveedor: 'Totales',
              cantidad: report.purchasesCount,
              totalPen: toNumber(report.totalPen),
              igvDescontable: toNumber(report.deductibleIgvPen),
              pagadoPen: toNumber(report.paidPen),
              pendientePen: toNumber(report.pendingPen),
            },
          },
          {
            name: 'Detalle de compras',
            title: `${report.title} — Comprobantes`,
            subtitle,
            columns: [
              { key: 'fecha', header: 'Fecha', width: 13 },
              { key: 'comprobante', header: 'Comprobante', width: 22 },
              { key: 'proveedor', header: 'Proveedor', width: 28 },
              { key: 'docProveedor', header: 'Doc. proveedor', width: 16 },
              { key: 'moneda', header: 'Moneda', width: 10 },
              {
                key: 'subtotal',
                header: 'Base sin IGV',
                width: 15,
                align: 'right',
                numFmt: '#,##0.00',
              },
              { key: 'igv', header: 'IGV', width: 14, align: 'right', numFmt: '#,##0.00' },
              {
                key: 'totalPen',
                header: 'Total (S/)',
                width: 16,
                align: 'right',
                numFmt: '#,##0.00',
              },
              { key: 'descuentaIgv', header: 'Descuenta IGV', width: 16 },
              { key: 'estado', header: 'Estado', width: 14 },
              { key: 'pago', header: 'Pago', width: 14 },
            ],
            rows: report.items.map((item) => ({
              fecha: item.issueDate,
              comprobante: item.voucherLabel,
              proveedor: item.supplierName,
              docProveedor: item.supplierDocument,
              moneda: item.currency,
              subtotal: toNumber(item.subtotal),
              igv: toNumber(item.igvAmount),
              totalPen: toNumber(item.totalPen),
              descuentaIgv: item.deductibleIgvLabel,
              estado: item.statusLabel,
              pago: item.paymentStatusLabel,
            })),
          },
        ],
      };

    case 'igv-monthly':
      return {
        creator: report.organizationName,
        sheets: [
          {
            name: 'Resumen IGV',
            title: report.title,
            subtitle,
            columns: [
              { key: 'concepto', header: 'Concepto', width: 42 },
              {
                key: 'monto',
                header: 'Importe (S/)',
                width: 18,
                align: 'right',
                numFmt: '#,##0.00',
              },
            ],
            rows: [
              {
                concepto: 'IGV cobrado en ventas del periodo',
                monto: toNumber(report.salesIgvPen),
              },
              {
                concepto: 'IGV de compras válidas para descontar',
                monto: toNumber(report.purchasesValidIgvPen),
              },
              {
                concepto: 'IGV de compras que no descuentan (informativo)',
                monto: toNumber(report.purchasesNonDeductibleIgvPen),
              },
              {
                concepto:
                  report.status === 'in_favor'
                    ? 'Saldo a favor del periodo'
                    : 'IGV neto a pagar a SUNAT',
                monto: toNumber(
                  report.status === 'in_favor' ? report.favorBalancePen : report.amountToPayPen,
                ),
              },
            ],
          },
          {
            name: 'Comprobantes',
            title: `${report.title} — Detalle`,
            subtitle,
            columns: [
              { key: 'tipo', header: 'Operación', width: 14 },
              { key: 'fecha', header: 'Fecha', width: 13 },
              { key: 'comprobante', header: 'Comprobante', width: 22 },
              { key: 'persona', header: 'Cliente o proveedor', width: 28 },
              { key: 'base', header: 'Base (S/)', width: 15, align: 'right', numFmt: '#,##0.00' },
              { key: 'igv', header: 'IGV (S/)', width: 15, align: 'right', numFmt: '#,##0.00' },
              { key: 'total', header: 'Total (S/)', width: 15, align: 'right', numFmt: '#,##0.00' },
              { key: 'aplica', header: 'Aplica al cálculo', width: 22 },
            ],
            rows: report.documents.map((doc) => ({
              tipo: doc.kindLabel,
              fecha: doc.issueDate,
              comprobante: doc.voucherLabel,
              persona: doc.partyName,
              base: toNumber(doc.baseAmountPen),
              igv: toNumber(doc.igvPen),
              total: toNumber(doc.totalPen),
              aplica: doc.appliesToBalanceLabel,
            })),
          },
        ],
      };

    case 'rent-advance':
      return {
        creator: report.organizationName,
        sheets: [
          {
            name: 'Pago a cuenta Renta',
            title: report.title,
            subtitle,
            columns: [
              { key: 'concepto', header: 'Concepto', width: 46 },
              { key: 'valor', header: 'Valor', width: 26, align: 'right' },
            ],
            rows: [
              { concepto: 'Régimen tributario', valor: report.taxRegimeLabel },
              {
                concepto: 'UIT vigente aplicada',
                valor: formatMoneyDisplay('PEN', report.uitValuePen),
              },
              {
                concepto: `Tope de ingresos anuales (${report.uitLimit} UIT)`,
                valor: formatMoneyDisplay('PEN', report.thresholdPen),
              },
              {
                concepto: `Ingresos netos acumulados (${report.fiscalYear})`,
                valor: formatMoneyDisplay('PEN', report.annualNetIncomePen),
              },
              {
                concepto: 'Ingresos netos del periodo',
                valor: formatMoneyDisplay('PEN', report.periodNetIncomePen),
              },
              { concepto: 'Tasa aplicada', valor: report.appliedRatePercent },
              {
                concepto: 'Pago a cuenta estimado',
                valor: formatMoneyDisplay('PEN', report.advancePaymentPen),
              },
            ],
          },
        ],
      };

    case 'income-statement':
      return {
        creator: report.organizationName,
        sheets: [
          {
            name: 'Estado de resultados',
            title: report.title,
            subtitle,
            columns: [
              { key: 'concepto', header: 'Concepto', width: 44 },
              {
                key: 'monto',
                header: 'Importe (S/)',
                width: 18,
                align: 'right',
                numFmt: '#,##0.00',
              },
            ],
            rows: [
              { concepto: 'Ventas netas (sin IGV)', monto: toNumber(report.salesNetPen) },
              { concepto: '(-) Compras netas (sin IGV)', monto: toNumber(report.purchasesNetPen) },
              { concepto: '(=) Margen bruto estimado', monto: toNumber(report.grossMarginPen) },
              {
                concepto: '(-) Gastos y salidas directas del periodo',
                monto: toNumber(report.operatingExpensesPen),
              },
              { concepto: '(=) Resultado neto estimado', monto: toNumber(report.netResultPen) },
            ],
          },
          {
            name: 'Gastos directos',
            title: `${report.title} — Gastos directos`,
            subtitle,
            columns: [
              { key: 'fecha', header: 'Fecha', width: 13 },
              { key: 'cuenta', header: 'Cuenta', width: 22 },
              { key: 'descripcion', header: 'Descripción', width: 38 },
              { key: 'monto', header: 'Monto (S/)', width: 16, align: 'right', numFmt: '#,##0.00' },
            ],
            rows: report.expenseItems.map((e) => ({
              fecha: e.businessDate,
              cuenta: e.accountName,
              descripcion: e.description,
              monto: toNumber(e.amountPen),
            })),
          },
        ],
      };
  }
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
