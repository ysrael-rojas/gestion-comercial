import type { ReportDataResponse } from '@gestion-comercial/contract';
import { Money } from '@gestion-comercial/domain';
import type { SpreadsheetWorkbookSpec } from '../excel-exporter.adapter.js';
import { formatLimaTimestamp, formatMoneyDisplay } from '../reports-labels.js';

const AGING_BUCKET_LABELS: Record<string, string> = {
  '0-30': '0 a 30 días',
  '31-60': '31 a 60 días',
  '61-90': '61 a 90 días',
  '90+': 'Más de 90 días',
};

function safeMoneyToNumber(amount: string): number {
  const num = Money.fromString(amount).toDecimal().toNumber();
  if (!Number.isFinite(num)) {
    throw new RangeError(`Monto monetario fuera de rango numérico seguro: "${amount}"`);
  }
  return num;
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
              monto: safeMoneyToNumber(m.amount),
            })),
            totalsRow: {
              fecha: 'Totales (PEN)',
              detalle: report.hasUsdActivity
                ? `PEN: +${formatMoneyDisplay('PEN', report.totalInPen)} / -${formatMoneyDisplay('PEN', report.totalOutPen)} · USD: +${formatMoneyDisplay('USD', report.totalInUsd)} / -${formatMoneyDisplay('USD', report.totalOutUsd)}`
                : `Entró ${formatMoneyDisplay('PEN', report.totalInPen)} · Salió ${formatMoneyDisplay('PEN', report.totalOutPen)}`,
              monto: safeMoneyToNumber(report.netChangePen),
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
              inicial: safeMoneyToNumber(a.openingPeriodBalance),
              entradas: safeMoneyToNumber(a.totalIn),
              salidas: safeMoneyToNumber(a.totalOut),
              flujoNeto: safeMoneyToNumber(a.netFlow),
              cierre: safeMoneyToNumber(a.closingPeriodBalance),
            })),
            totalsRow: {
              cuenta: 'Total Soles (PEN)',
              moneda: 'PEN',
              entradas: safeMoneyToNumber(report.totalInPen),
              salidas: safeMoneyToNumber(report.totalOutPen),
              flujoNeto: safeMoneyToNumber(report.netFlowPen),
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
              monto: safeMoneyToNumber(m.amount),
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
              porVencer: safeMoneyToNumber(p.currentPen),
              vencido: safeMoneyToNumber(p.overduePen),
              b030: safeMoneyToNumber(p.bucket0To30Pen),
              b3160: safeMoneyToNumber(p.bucket31To60Pen),
              b6190: safeMoneyToNumber(p.bucket61To90Pen),
              b90plus: safeMoneyToNumber(p.bucket90PlusPen),
              total: safeMoneyToNumber(p.totalPendingPen),
            })),
            totalsRow: {
              nombre: 'Total',
              porVencer: safeMoneyToNumber(report.currentPen),
              vencido: safeMoneyToNumber(report.overduePen),
              b030: safeMoneyToNumber(
                report.buckets.find((b) => b.bucket === '0-30')?.amountPen ?? '0.00',
              ),
              b3160: safeMoneyToNumber(
                report.buckets.find((b) => b.bucket === '31-60')?.amountPen ?? '0.00',
              ),
              b6190: safeMoneyToNumber(
                report.buckets.find((b) => b.bucket === '61-90')?.amountPen ?? '0.00',
              ),
              b90plus: safeMoneyToNumber(
                report.buckets.find((b) => b.bucket === '90+')?.amountPen ?? '0.00',
              ),
              total: safeMoneyToNumber(report.totalPendingPen),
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
              totalDoc: safeMoneyToNumber(item.expectedAmount),
              abonado: safeMoneyToNumber(item.paidAmount),
              pendientePen: safeMoneyToNumber(item.pendingPen),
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
              totalPen: safeMoneyToNumber(c.totalPen),
              cobradoPen: safeMoneyToNumber(c.collectedPen),
              pendientePen: safeMoneyToNumber(c.pendingPen),
            })),
            totalsRow: {
              cliente: 'Totales',
              cantidad: report.salesCount,
              totalPen: safeMoneyToNumber(report.totalPen),
              cobradoPen: safeMoneyToNumber(report.collectedPen),
              pendientePen: safeMoneyToNumber(report.pendingPen),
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
              subtotal: safeMoneyToNumber(item.subtotal),
              igv: safeMoneyToNumber(item.igvAmount),
              totalPen: safeMoneyToNumber(item.totalPen),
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
              totalPen: safeMoneyToNumber(s.totalPen),
              igvDescontable: safeMoneyToNumber(s.deductibleIgvPen),
              pagadoPen: safeMoneyToNumber(s.paidPen),
              pendientePen: safeMoneyToNumber(s.pendingPen),
            })),
            totalsRow: {
              proveedor: 'Totales',
              cantidad: report.purchasesCount,
              totalPen: safeMoneyToNumber(report.totalPen),
              igvDescontable: safeMoneyToNumber(report.deductibleIgvPen),
              pagadoPen: safeMoneyToNumber(report.paidPen),
              pendientePen: safeMoneyToNumber(report.pendingPen),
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
              subtotal: safeMoneyToNumber(item.subtotal),
              igv: safeMoneyToNumber(item.igvAmount),
              totalPen: safeMoneyToNumber(item.totalPen),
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
                monto: safeMoneyToNumber(report.salesIgvPen),
              },
              {
                concepto: 'IGV de compras válidas para descontar',
                monto: safeMoneyToNumber(report.purchasesValidIgvPen),
              },
              {
                concepto: 'IGV de compras que no descuentan (informativo)',
                monto: safeMoneyToNumber(report.purchasesNonDeductibleIgvPen),
              },
              {
                concepto:
                  report.status === 'in_favor'
                    ? 'Saldo a favor del periodo'
                    : 'IGV neto a pagar a SUNAT',
                monto: safeMoneyToNumber(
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
              base: safeMoneyToNumber(doc.baseAmountPen),
              igv: safeMoneyToNumber(doc.igvPen),
              total: safeMoneyToNumber(doc.totalPen),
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
              { concepto: 'Ventas netas (sin IGV)', monto: safeMoneyToNumber(report.salesNetPen) },
              {
                concepto: '(-) Compras netas (sin IGV)',
                monto: safeMoneyToNumber(report.purchasesNetPen),
              },
              {
                concepto: '(=) Margen bruto estimado',
                monto: safeMoneyToNumber(report.grossMarginPen),
              },
              {
                concepto: '(-) Gastos y salidas directas del periodo',
                monto: safeMoneyToNumber(report.operatingExpensesPen),
              },
              {
                concepto: '(=) Resultado neto estimado',
                monto: safeMoneyToNumber(report.netResultPen),
              },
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
              monto: safeMoneyToNumber(e.amountPen),
            })),
          },
        ],
      };
  }
}
