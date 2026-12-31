import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDb, paymentObligations, withOrganization } from '@gestion-comercial/db';
import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
import {
  businessDate,
  computeRucCheckDigit,
  type ReportDataResponse,
  type ReportType,
} from '@gestion-comercial/domain';
import type { INestApplication } from '@nestjs/common';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConfiguredApp } from '../../src/app.factory.js';
import { mapReportToPdf, mapReportToSpreadsheet } from '../../src/reports/report-export.mapper.js';

async function signInBearer(baseUrl: string, email: string, password: string): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://localhost:3000',
    },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status).toBe(200);
  const token = res.headers.get('set-auth-token');
  expect(token).toBeTruthy();
  return token ?? '';
}

function makeValidRuc(baseTenDigits: string): string {
  return `${baseTenDigits}${computeRucCheckDigit(baseTenDigits)}`;
}

function addDaysIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map((part) => Number(part));
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + days));
  return dt.toISOString().slice(0, 10);
}

const FORBIDDEN_TERMS = [
  'ledger',
  'asiento',
  'partida',
  'devengo',
  'valor de venta',
  'crédito fiscal',
  'credito fiscal',
  'detracción',
  'detraccion',
  'percepción',
  'percepcion',
  'retención',
  'retencion',
  'catálogo',
  'catalogo',
  'correlativo',
  'comprobante de pago',
  'conciliación',
  'conciliacion',
  'contraparte',
  'contrapartes',
  'arqueo',
  'arqueos',
  'is_credit_fiscal',
  'ledger_entries',
];

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(collectStrings);
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
}

function assertZeroForbiddenCopy(payload: unknown) {
  const allText = collectStrings(payload).join('\n').toLowerCase();
  for (const term of FORBIDDEN_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu');
    expect(regex.test(allText), `Found forbidden term "${term}" in report output`).toBe(false);
  }
}

async function pollExportJob(
  baseUrl: string,
  token: string,
  reportType: ReportType,
  format: 'pdf' | 'xlsx',
  preset: 'today' | 'this_month',
): Promise<{ jobId: string; buffer: Buffer; contentType: string; fileName: string }> {
  const startRes = await fetch(`${baseUrl}/api/v1/reports/${reportType}/export`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ format, preset }),
  });
  expect(startRes.status).toBe(202);
  const started = (await startRes.json()) as { jobId: string; status: string };
  expect(started.jobId).toBeTruthy();

  let completed = false;
  for (let i = 0; i < 60; i += 1) {
    const statusRes = await fetch(`${baseUrl}/api/v1/reports/jobs/${started.jobId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      status: string;
      errorMessage: string | null;
      fileName: string | null;
    };
    if (statusJson.status === 'completed') {
      completed = true;
      break;
    }
    if (statusJson.status === 'failed') {
      throw new Error(`Export job failed: ${statusJson.errorMessage}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  expect(completed).toBe(true);

  const downloadRes = await fetch(`${baseUrl}/api/v1/reports/jobs/${started.jobId}/download`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(downloadRes.status).toBe(200);
  const contentType = downloadRes.headers.get('content-type') ?? '';
  const disposition = downloadRes.headers.get('content-disposition') ?? '';
  const arrayBuf = await downloadRes.arrayBuffer();
  return {
    jobId: started.jobId,
    buffer: Buffer.from(arrayBuf),
    contentType,
    fileName: disposition,
  };
}

describe('Slice 10 integration: 9 reports numeric accuracy, pg-boss async PDF/Excel, CASL & cross-org isolation', () => {
  let container: StartedPostgreSqlContainer;
  let adminUrl: string;
  let appUserUrl: string;
  let seed: SeedResult;
  let app: INestApplication;
  let baseUrl: string;
  let tokenAdminA: string;
  let tokenAccountantA: string;
  let tokenCashierA: string;
  let tokenSellerA: string;
  let tokenAdminB: string;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:18')
      .withDatabase('gestion_comercial')
      .withUsername('postgres')
      .withPassword('postgres_test_password')
      .start();

    adminUrl = container.getConnectionUri();
    const host = container.getHost();
    const port = container.getMappedPort(5432);
    appUserUrl = `postgresql://app_user:app_dev_password@${host}:${port}/gestion_comercial`;

    const initSqlPath = resolve(import.meta.dirname, '../../../../infra/scripts/init-db.sql');
    const initSql = readFileSync(initSqlPath, 'utf8');

    const { pool: adminPool, db: adminDb } = createDb(adminUrl);
    try {
      await adminPool.query(initSql);
      const migrationsFolder = resolve(import.meta.dirname, '../../../../packages/db/drizzle');
      await migrate(adminDb, { migrationsFolder });
    } finally {
      await adminPool.end();
    }

    seed = await seedDatabase(adminUrl);

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = appUserUrl;
    process.env.BETTER_AUTH_SECRET = 'integration-test-secret-at-least-32-chars';
    process.env.WEB_URL = 'http://localhost:3000';
    process.env.BETTER_AUTH_URL = 'http://localhost:3001';

    app = await createConfiguredApp();
    await app.listen(0, '127.0.0.1');
    const serverAddress = app.getHttpServer().address();
    if (!serverAddress || typeof serverAddress === 'string') {
      throw new Error('Failed to bind test HTTP server');
    }
    baseUrl = `http://127.0.0.1:${serverAddress.port}`;

    tokenAdminA = await signInBearer(baseUrl, seed.users.adminA.email, 'Admin1234!');
    tokenAccountantA = await signInBearer(baseUrl, seed.users.accountantA.email, 'Contador1234!');
    tokenCashierA = await signInBearer(baseUrl, seed.users.cashierA.email, 'Cajero1234!');
    tokenSellerA = await signInBearer(baseUrl, seed.users.sellerA.email, 'Vendedor1234!');
    tokenAdminB = await signInBearer(baseUrl, seed.users.adminB.email, 'Admin1234!');
  });

  afterAll(async () => {
    await app?.close();
    await container?.stop();
  });

  it('computes exact numbers for all 9 reports, enforces CASL + cross-org pg-boss isolation, and exports valid PDF/Excel', async () => {
    const today = businessDate(new Date());

    // Setup Org A: cash box + bank account + open cash session + series
    const cashAccRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAdminA}` },
      body: JSON.stringify({
        kind: 'cash_box',
        name: 'Caja Tienda',
        currency: 'PEN',
        openingBalance: '0.00',
      }),
    });
    expect(cashAccRes.status).toBe(201);
    const cashAcc = (await cashAccRes.json()) as { id: string };

    const bankAccRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAdminA}` },
      body: JSON.stringify({
        kind: 'bank',
        name: 'BCP Principal',
        bankName: 'BCP',
        currency: 'PEN',
        openingBalance: '1000.00',
      }),
    });
    expect(bankAccRes.status).toBe(201);

    const openSessionRes = await fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenAdminA}`,
        'Idempotency-Key': 'slice10-open-cash-1',
      },
      body: JSON.stringify({ accountId: cashAcc.id, openingAmount: '200.00' }),
    });
    expect(openSessionRes.status).toBe(201);

    const seriesBoletaRes = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAdminA}` },
      body: JSON.stringify({
        voucherType: '03',
        series: 'B010',
        numberingMode: 'auto',
        validFrom: '2026-01-01',
        isDefault: true,
      }),
    });
    expect(seriesBoletaRes.status).toBe(201);

    const seriesFacturaRes = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAdminA}` },
      body: JSON.stringify({
        voucherType: '01',
        series: 'F010',
        numberingMode: 'auto',
        validFrom: '2026-01-01',
        isDefault: true,
      }),
    });
    expect(seriesFacturaRes.status).toBe(201);

    // Direct manual expense S/ 40.00 from cash box
    const manualExpenseRes = await fetch(`${baseUrl}/api/v1/ledger/entries`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenAdminA}`,
        'Idempotency-Key': 'slice10-manual-exp-1',
      },
      body: JSON.stringify({
        accountId: cashAcc.id,
        direction: 'out',
        amount: '40.00',
        note: 'Compra de útiles de limpieza',
      }),
    });
    expect(manualExpenseRes.status).toBe(201);

    // Customer & Supplier
    const customerRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAdminA}` },
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '1',
        documentNumber: '44556677',
        legalName: 'Juan Pérez Torres',
        paymentTermsDays: 15,
      }),
    });
    expect(customerRes.status).toBe(201);
    const customer = (await customerRes.json()) as { id: string };

    const supplierRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAdminA}` },
      body: JSON.stringify({
        isCustomer: false,
        isSupplier: true,
        documentType: '6',
        documentNumber: makeValidRuc('2055112233'),
        legalName: 'Distribuidora Andina S.A.C.',
        paymentTermsDays: 30,
      }),
    });
    expect(supplierRes.status).toBe(201);
    const supplier = (await supplierRes.json()) as { id: string };

    // Sale 1: Cash sale S/ 118.00 (subtotal 100.00, igv 18.00) emitted then collected into Caja Tienda
    const sale1Res = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenAdminA}`,
      },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer.id,
        currency: 'PEN',
        amount: '118.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    expect(sale1Res.status).toBe(201);
    const sale1 = (await sale1Res.json()) as { id: string };

    const collectRes = await fetch(`${baseUrl}/api/v1/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenAdminA}`,
        'Idempotency-Key': 'slice10-collect-1',
      },
      body: JSON.stringify({
        saleId: sale1.id,
        amount: '118.00',
        method: '008',
        accountId: cashAcc.id,
      }),
    });
    expect(collectRes.status).toBe(201);

    // Sale 2: Credit sale S/ 590.00 (subtotal 500.00, igv 90.00) split across 4 installments
    const creditSaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAdminA}` },
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        counterpartyId: customer.id,
        currency: 'PEN',
        amount: '590.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: addDaysIsoDate(today, 30),
        installmentCount: 4,
        installments: [
          { dueDate: today, amount: '100.00' },
          { dueDate: addDaysIsoDate(today, 10), amount: '150.00' },
          { dueDate: addDaysIsoDate(today, 20), amount: '140.00' },
          { dueDate: addDaysIsoDate(today, 30), amount: '200.00' },
        ],
      }),
    });
    expect(creditSaleRes.status).toBe(201);
    const creditSale = (await creditSaleRes.json()) as {
      id: string;
      obligations: Array<{ id: string; dueDate: string; expectedAmount: string }>;
    };

    // Partial payment S/ 50.00 on the 90+ day installment -> leaves S/ 150.00 in 90+ bucket
    const oldestOb = creditSale.obligations.find((o) => o.expectedAmount === '200.00');
    if (!oldestOb) throw new Error('Missing 200.00 obligation');
    const partialPayRes = await fetch(`${baseUrl}/api/v1/obligations/${oldestOb.id}/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenAdminA}`,
        'Idempotency-Key': 'slice10-fiado-partial-1',
      },
      body: JSON.stringify({
        parts: [{ method: '008', amount: '50.00', accountId: cashAcc.id }],
        note: 'Abono parcial',
      }),
    });
    expect(partialPayRes.status).toBe(201);

    // Sale 3: Voided sale S/ 999.00 (must be excluded from totals)
    const saleToVoidRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAdminA}` },
      body: JSON.stringify({
        voucherType: '03',
        counterpartyId: customer.id,
        currency: 'PEN',
        amount: '999.00',
        includesIgv: true,
      }),
    });
    expect(saleToVoidRes.status).toBe(201);
    const saleToVoid = (await saleToVoidRes.json()) as { id: string };

    const voidRes = await fetch(`${baseUrl}/api/v1/sales/${saleToVoid.id}/void`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAdminA}` },
      body: JSON.stringify({ reason: 'Anulada de prueba' }),
    });
    expect(voidRes.status).toBe(200);

    // Purchase 1: Deductible S/ 236.00 (subtotal 200.00, igv 36.00, isCreditFiscal: true) unpaid credit 30d -> creates current payable
    const purchase1Res = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAdminA}` },
      body: JSON.stringify({
        supplierId: supplier.id,
        voucherType: '01',
        series: 'F001',
        correlativo: 101,
        issueDate: today,
        currency: 'PEN',
        amount: '236.00',
        includesIgv: true,
        isCreditFiscal: true,
        paymentCondition: 'credit',
        creditDueDate: addDaysIsoDate(today, 30),
        installmentCount: 1,
      }),
    });
    expect(purchase1Res.status).toBe(201);

    // Purchase 2: Non-deductible S/ 118.00 (subtotal 100.00, igv 18.00, isCreditFiscal: false)
    const purchase2Res = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAdminA}` },
      body: JSON.stringify({
        supplierId: supplier.id,
        voucherType: '03',
        series: 'B001',
        correlativo: 202,
        issueDate: today,
        currency: 'PEN',
        amount: '118.00',
        includesIgv: true,
        isCreditFiscal: false,
      }),
    });
    expect(purchase2Res.status).toBe(201);

    // Move credit sale installment dueDates into aging buckets & purchase 2 payable back 40 days via direct RLS tx
    const { pool: adminPool, db: adminDb } = createDb(adminUrl);
    try {
      await withOrganization(adminDb, seed.orgA.id, async (tx) => {
        const agingOffsets = new Map<string, number>([
          ['100.00', -10],
          ['150.00', -45],
          ['140.00', -75],
          ['200.00', -105],
        ]);
        for (const ob of creditSale.obligations) {
          const offset = agingOffsets.get(ob.expectedAmount);
          if (offset !== undefined) {
            await tx
              .update(paymentObligations)
              .set({ dueDate: addDaysIsoDate(today, offset) })
              .where(eq(paymentObligations.id, ob.id));
          }
        }
        const obs = await tx
          .select({ id: paymentObligations.id, expectedAmount: paymentObligations.expectedAmount })
          .from(paymentObligations)
          .where(eq(paymentObligations.kind, 'payable'));
        const p2Ob = obs.find((o) => o.expectedAmount === '118.00');
        if (p2Ob) {
          await tx
            .update(paymentObligations)
            .set({ dueDate: addDaysIsoDate(today, -40) })
            .where(eq(paymentObligations.id, p2Ob.id));
        }
      });
    } finally {
      await adminPool.end();
    }

    // --- Verify all 9 reports JSON responses & exact math ---
    const reportResults = new Map<ReportType, ReportDataResponse>();
    const allReportTypes: ReportType[] = [
      'cash-today',
      'cash-flow',
      'receivables-aging',
      'payables-aging',
      'sales-period',
      'purchases-period',
      'igv-monthly',
      'rent-advance',
      'income-statement',
    ];

    for (const rt of allReportTypes) {
      const preset = rt === 'cash-today' ? 'today' : 'this_month';
      const res = await fetch(`${baseUrl}/api/v1/reports/${rt}?preset=${preset}`, {
        headers: { Authorization: `Bearer ${tokenAccountantA}` },
      });
      expect(res.status, `Accountant GET ${rt}`).toBe(200);
      const data = (await res.json()) as ReportDataResponse;
      assertZeroForbiddenCopy(data);
      assertZeroForbiddenCopy(mapReportToSpreadsheet(data));
      assertZeroForbiddenCopy(mapReportToPdf(data));
      reportResults.set(rt, data);
    }

    const cashToday = reportResults.get('cash-today') as Extract<
      ReportDataResponse,
      { reportType: 'cash-today' }
    >;
    // In: 200.00 (apertura sesión) + 118.00 + 50.00 = 368.00 | Out: 40.00 -> Closing 328.00
    expect(cashToday.totalInPen).toBe('368.00');
    expect(cashToday.totalOutPen).toBe('40.00');
    expect(cashToday.closingBalancePen).toBe('328.00');

    const cashFlow = reportResults.get('cash-flow') as Extract<
      ReportDataResponse,
      { reportType: 'cash-flow' }
    >;
    expect(cashFlow.totalInPen).toBe('368.00');
    expect(cashFlow.totalOutPen).toBe('40.00');
    expect(cashFlow.netFlowPen).toBe('328.00');
    expect(cashFlow.accounts.length).toBe(2);
    expect(cashFlow.movementsTruncated).toBe(false);
    expect(cashFlow.totalMovementsCount).toBe(cashFlow.movements.length);
    expect(cashFlow.totalMovementsCount).toBeGreaterThanOrEqual(0);

    const receivablesAging = reportResults.get('receivables-aging') as Extract<
      ReportDataResponse,
      { reportType: 'receivables-aging' }
    >;
    // 100 (0-30) + 150 (31-60) + 140 (61-90) + 150 (90+) = 540.00
    expect(receivablesAging.totalPendingPen).toBe('540.00');
    expect(receivablesAging.overduePen).toBe('540.00');
    expect(receivablesAging.buckets).toEqual([
      { bucket: '0-30', amountPen: '100.00', count: 1 },
      { bucket: '31-60', amountPen: '150.00', count: 1 },
      { bucket: '61-90', amountPen: '140.00', count: 1 },
      { bucket: '90+', amountPen: '150.00', count: 1 },
    ]);

    const payablesAging = reportResults.get('payables-aging') as Extract<
      ReportDataResponse,
      { reportType: 'payables-aging' }
    >;
    // 236.00 (0-30 due in 30d, current) + 118.00 (31-60 overdue 40d) = 354.00
    expect(payablesAging.totalPendingPen).toBe('354.00');
    expect(payablesAging.currentPen).toBe('236.00');
    expect(payablesAging.overduePen).toBe('118.00');

    const salesPeriod = reportResults.get('sales-period') as Extract<
      ReportDataResponse,
      { reportType: 'sales-period' }
    >;
    expect(salesPeriod.salesCount).toBe(2);
    expect(salesPeriod.voidedCount).toBe(1);
    expect(salesPeriod.totalNetPen).toBe('600.00');
    expect(salesPeriod.totalIgvPen).toBe('108.00');
    expect(salesPeriod.totalPen).toBe('708.00');
    expect(salesPeriod.collectedPen).toBe('168.00');
    expect(salesPeriod.pendingPen).toBe('540.00');

    const purchasesPeriod = reportResults.get('purchases-period') as Extract<
      ReportDataResponse,
      { reportType: 'purchases-period' }
    >;
    expect(purchasesPeriod.purchasesCount).toBe(2);
    expect(purchasesPeriod.totalNetPen).toBe('300.00');
    expect(purchasesPeriod.deductibleIgvPen).toBe('36.00');
    expect(purchasesPeriod.nonDeductibleIgvPen).toBe('18.00');
    expect(purchasesPeriod.totalPen).toBe('354.00');

    const igvMonthly = reportResults.get('igv-monthly') as Extract<
      ReportDataResponse,
      { reportType: 'igv-monthly' }
    >;
    expect(igvMonthly.salesIgvPen).toBe('108.00');
    expect(igvMonthly.purchasesValidIgvPen).toBe('36.00');
    expect(igvMonthly.purchasesNonDeductibleIgvPen).toBe('18.00');
    expect(igvMonthly.amountToPayPen).toBe('72.00');
    expect(igvMonthly.status).toBe('payable');

    const rentAdvance = reportResults.get('rent-advance') as Extract<
      ReportDataResponse,
      { reportType: 'rent-advance' }
    >;
    expect(rentAdvance.uitValuePen).toBe('5500.00');
    expect(rentAdvance.uitLimit).toBe(300);
    expect(rentAdvance.thresholdPen).toBe('1650000.00');
    expect(rentAdvance.periodNetIncomePen).toBe('600.00');
    expect(rentAdvance.appliedRate).toBe('0.0100');
    expect(rentAdvance.advancePaymentPen).toBe('6.00');

    const incomeStatement = reportResults.get('income-statement') as Extract<
      ReportDataResponse,
      { reportType: 'income-statement' }
    >;
    expect(incomeStatement.salesNetPen).toBe('600.00');
    expect(incomeStatement.purchasesNetPen).toBe('300.00');
    expect(incomeStatement.grossMarginPen).toBe('300.00');
    expect(incomeStatement.operatingExpensesPen).toBe('40.00');
    expect(incomeStatement.netResultPen).toBe('260.00');
    expect(incomeStatement.resultStatus).toBe('profit');

    // --- Verify async pg-boss exports: PDF & Excel ---
    const pdfExport = await pollExportJob(baseUrl, tokenAccountantA, 'cash-today', 'pdf', 'today');
    expect(pdfExport.contentType).toContain('application/pdf');
    expect(pdfExport.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');
    expect(pdfExport.buffer.byteLength).toBeGreaterThan(1000);

    const igvPdfExport = await pollExportJob(
      baseUrl,
      tokenAdminA,
      'igv-monthly',
      'pdf',
      'this_month',
    );
    expect(igvPdfExport.buffer.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    const xlsxExport = await pollExportJob(
      baseUrl,
      tokenAccountantA,
      'receivables-aging',
      'xlsx',
      'this_month',
    );
    expect(xlsxExport.contentType).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(xlsxExport.buffer.subarray(0, 2).toString('utf8')).toBe('PK');
    expect(xlsxExport.buffer.byteLength).toBeGreaterThan(1500);

    // --- Cross-org isolation: Org B cannot read or download Org A's job ---
    const crossStatusRes = await fetch(`${baseUrl}/api/v1/reports/jobs/${pdfExport.jobId}`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(crossStatusRes.status).toBe(404);

    const crossDownloadRes = await fetch(
      `${baseUrl}/api/v1/reports/jobs/${pdfExport.jobId}/download`,
      {
        headers: { Authorization: `Bearer ${tokenAdminB}` },
      },
    );
    expect(crossDownloadRes.status).toBe(404);

    // --- CASL permissions ---
    // Seller: 403 on reports & exports
    const sellerGetRes = await fetch(`${baseUrl}/api/v1/reports/cash-today`, {
      headers: { Authorization: `Bearer ${tokenSellerA}` },
    });
    expect(sellerGetRes.status).toBe(403);

    const sellerExportRes = await fetch(`${baseUrl}/api/v1/reports/cash-today/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenSellerA}` },
      body: JSON.stringify({ format: 'pdf', preset: 'today' }),
    });
    expect(sellerExportRes.status).toBe(403);

    // Cashier: 403 on non-cash reports & exports
    const cashierSalesReportRes = await fetch(`${baseUrl}/api/v1/reports/sales-period`, {
      headers: { Authorization: `Bearer ${tokenCashierA}` },
    });
    expect(cashierSalesReportRes.status).toBe(403);

    const cashierExportRes = await fetch(`${baseUrl}/api/v1/reports/cash-today/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenCashierA}` },
      body: JSON.stringify({ format: 'pdf', preset: 'today' }),
    });
    expect(cashierExportRes.status).toBe(403);

    // Accountant: read-only, still blocked (403) on mutating endpoints
    const accountantCreateSaleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenAccountantA}` },
      body: JSON.stringify({}),
    });
    expect(accountantCreateSaleRes.status).toBe(403);
  });

  it('separates PEN and USD cash boxes in cash-today report', async () => {
    const usdBoxRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Caja USD Reporte',
        kind: 'cash_box',
        currency: 'USD',
        openingBalance: '100.00',
      }),
    });
    expect(usdBoxRes.status).toBe(201);

    const penBoxRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenAdminB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Caja PEN Reporte',
        kind: 'cash_box',
        currency: 'PEN',
        openingBalance: '250.00',
      }),
    });
    expect(penBoxRes.status).toBe(201);

    const reportRes = await fetch(`${baseUrl}/api/v1/reports/cash-today?preset=today`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    expect(reportRes.status).toBe(200);
    const report = (await reportRes.json()) as {
      closingBalancePen: string | null;
      closingBalanceUsd: string | null;
      hasUsdActivity: boolean;
    };
    expect(report.closingBalancePen).toBe('250.00');
    expect(report.closingBalanceUsd).toBe('100.00');
    expect(report.hasUsdActivity).toBe(true);
  });
});
