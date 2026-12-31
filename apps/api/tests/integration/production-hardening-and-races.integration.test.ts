import { type SeedResult, seedDatabase } from '@gestion-comercial/db/seed';
import {
  addDaysIsoDate,
  businessDate,
  createEmptyDenominationCounts,
} from '@gestion-comercial/domain';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConfiguredApp } from '../../src/app.factory.js';
import { ExcelJsSpreadsheetExporter } from '../../src/reports/excel-exporter.adapter.js';
import { createIsolatedTestDb, type IsolatedTestDb } from './helpers/shared-pg.js';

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

function authJsonHeaders(token: string, idempotencyKey?: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
  };
}

describe('Oleada 3 integration: HTTP hardening, probes, Excel safety & Promise.all race conditions', () => {
  let testDb: IsolatedTestDb;
  let adminUrl: string;
  let appUserUrl: string;
  let seed: SeedResult;
  let app: INestApplication;
  let baseUrl: string;
  let tokenAdminA: string;

  let cashBoxId: string;
  let bankAccountId: string;
  let boletaSeriesId: string;
  let customerId: string;
  let supplierId: string;
  const today = businessDate(new Date());
  const dueDatePlus30 = addDaysIsoDate(today, 30);

  beforeAll(async () => {
    testDb = await createIsolatedTestDb('oleada3_hardening_races');
    adminUrl = testDb.adminUrl;
    appUserUrl = testDb.appUserUrl;
    seed = await seedDatabase(adminUrl);

    process.env.NODE_ENV = 'test';
    process.env.ENABLE_RATE_LIMIT_IN_TEST = 'false';
    process.env.DATABASE_URL = appUserUrl;
    process.env.BETTER_AUTH_SECRET = 'integration-test-secret-at-least-32-chars';
    process.env.WEB_URL = 'http://localhost:3000';
    process.env.BETTER_AUTH_URL = 'http://localhost:3001';

    app = await createConfiguredApp();
    await app.listen(0, '127.0.0.1');
    const addr = app.getHttpServer().address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind ephemeral port');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;

    tokenAdminA = await signInBearer(baseUrl, seed.users.adminA.email, 'Admin1234!');

    const cashRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: authJsonHeaders(tokenAdminA),
      body: JSON.stringify({
        kind: 'cash_box',
        name: 'Caja Race Test',
        currency: 'PEN',
        openingBalance: '5000.00',
      }),
    });
    expect(cashRes.status).toBe(201);
    cashBoxId = ((await cashRes.json()) as { id: string }).id;

    const bankRes = await fetch(`${baseUrl}/api/v1/accounts`, {
      method: 'POST',
      headers: authJsonHeaders(tokenAdminA),
      body: JSON.stringify({
        kind: 'bank',
        name: 'Banco Race Test',
        bankName: 'BCP',
        currency: 'PEN',
        openingBalance: '5000.00',
      }),
    });
    expect(bankRes.status).toBe(201);
    bankAccountId = ((await bankRes.json()) as { id: string }).id;

    const seriesRes = await fetch(`${baseUrl}/api/v1/config/voucher-series`, {
      method: 'POST',
      headers: authJsonHeaders(tokenAdminA),
      body: JSON.stringify({
        voucherType: '03',
        series: 'BR01',
        numberingMode: 'auto',
        lastCorrelativo: 0,
        isDefault: true,
        effectiveFrom: '2026-01-01',
      }),
    });
    expect(seriesRes.status).toBe(201);
    boletaSeriesId = ((await seriesRes.json()) as { id: string }).id;

    const custRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: authJsonHeaders(tokenAdminA),
      body: JSON.stringify({
        isCustomer: true,
        isSupplier: false,
        documentType: '1',
        documentNumber: '44556677',
        legalName: 'Cliente Race Test',
      }),
    });
    expect(custRes.status).toBe(201);
    customerId = ((await custRes.json()) as { id: string }).id;

    const supRes = await fetch(`${baseUrl}/api/v1/counterparties`, {
      method: 'POST',
      headers: authJsonHeaders(tokenAdminA),
      body: JSON.stringify({
        isCustomer: false,
        isSupplier: true,
        documentType: '6',
        documentNumber: '20100070970',
        legalName: 'Proveedor Race Test S.A.C.',
      }),
    });
    expect(supRes.status).toBe(201);
    supplierId = ((await supRes.json()) as { id: string }).id;
  });

  afterAll(async () => {
    delete process.env.ENABLE_RATE_LIMIT_IN_TEST;
    delete process.env.RATE_LIMIT_MAX;
    await app?.close();
    await testDb?.cleanup();
  });

  it('sets helmet headers, omits x-powered-by, propagates X-Request-Id, and serves /health/live & /health/ready', async () => {
    const customId = 'req-trace-oleada3-001';
    const liveRes = await fetch(`${baseUrl}/api/v1/health/live`, {
      headers: { 'X-Request-Id': customId },
    });
    expect(liveRes.status).toBe(200);
    expect(liveRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(liveRes.headers.get('x-powered-by')).toBeNull();
    expect(liveRes.headers.get('x-request-id')).toBe(customId);
    const liveBody = (await liveRes.json()) as { status: string; timestamp: string };
    expect(liveBody.status).toBe('ok');

    const readyRes = await fetch(`${baseUrl}/api/v1/health/ready`);
    expect(readyRes.status).toBe(200);
    expect(readyRes.headers.get('x-request-id')).toBeTruthy();
    const readyBody = (await readyRes.json()) as { status: string; db: string; jobs: string };
    expect(readyBody.status).toBe('ok');
    expect(readyBody.db).toBe('up');
    expect(readyBody.jobs).toBe('up');
  });

  it('rejects report date ranges longer than 366 days and uses RFC 9457 without external type URL', async () => {
    const res = await fetch(
      `${baseUrl}/api/v1/reports/sales-period?preset=custom&from=2024-01-01&to=2025-06-01`,
      { headers: { Authorization: `Bearer ${tokenAdminA}` } },
    );
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
    const problem = (await res.json()) as { type: string; instance: string };
    expect(problem.type).toBe('about:blank');
    expect(problem.instance).toBe('/api/v1/reports/sales-period');
  });

  it('neutralizes formula-like strings in Excel exports (CWE-1236) while keeping numbers', async () => {
    const exporter = new ExcelJsSpreadsheetExporter();
    const buffer = await exporter.exportWorkbook({
      creator: 'Test',
      sheets: [
        {
          name: 'Datos',
          title: '=HYPERLINK("http://evil.example")',
          columns: [
            { key: 'label', header: 'Detalle' },
            { key: 'amount', header: 'Monto', numFmt: '#,##0.00' },
          ],
          rows: [
            { label: '=SUM(A1:A2)', amount: 125.5 },
            { label: '+cmd|calc!A0', amount: 10 },
          ],
        },
      ],
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const sheet = wb.getWorksheet('Datos');
    expect(sheet?.getRow(1).getCell(1).value).toBe(`'=HYPERLINK("http://evil.example")`);
    expect(sheet?.getRow(4).getCell(1).value).toBe(`'=SUM(A1:A2)`);
    expect(sheet?.getRow(4).getCell(2).value).toBe(125.5);
    expect(sheet?.getRow(5).getCell(1).value).toBe(`'+cmd|calc!A0`);
  });

  it('returns 429 RFC 9457 when rate limiting is enabled', async () => {
    process.env.ENABLE_RATE_LIMIT_IN_TEST = 'true';
    process.env.RATE_LIMIT_MAX = '2';
    const limitedApp = await createConfiguredApp();
    await limitedApp.listen(0, '127.0.0.1');
    const addr = limitedApp.getHttpServer().address();
    const limitedUrl = `http://127.0.0.1:${(addr as { port: number }).port}`;

    try {
      const r1 = await fetch(`${limitedUrl}/api/v1/me`);
      const r2 = await fetch(`${limitedUrl}/api/v1/me`);
      const r3 = await fetch(`${limitedUrl}/api/v1/me`);
      expect(r1.status).toBe(401);
      expect(r2.status).toBe(401);
      expect(r3.status).toBe(429);
      const body = (await r3.json()) as { type: string; status: number; title: string };
      expect(body.type).toBe('about:blank');
      expect(body.status).toBe(429);
      expect(body.title).toBe('Demasiadas solicitudes');
    } finally {
      delete process.env.ENABLE_RATE_LIMIT_IN_TEST;
      delete process.env.RATE_LIMIT_MAX;
      await limitedApp.close();
    }
  });

  it('handles Promise.all race for duplicate Idempotency-Key on POST /sales and POST /purchases', async () => {
    const saleKey = 'race-sale-idem-001';
    const saleBody = JSON.stringify({
      origin: 'this_system',
      voucherType: '03',
      voucherSeriesId: boletaSeriesId,
      counterpartyId: customerId,
      currency: 'PEN',
      amount: '100.00',
      includesIgv: true,
      paymentCondition: 'cash',
    });

    const saleResponses = await Promise.all([
      fetch(`${baseUrl}/api/v1/sales`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, saleKey),
        body: saleBody,
      }),
      fetch(`${baseUrl}/api/v1/sales`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, saleKey),
        body: saleBody,
      }),
    ]);

    for (const r of saleResponses) {
      expect(r.status).toBeLessThan(500);
    }
    const okSaleStatuses = saleResponses.filter((r) => r.status === 200 || r.status === 201);
    expect(okSaleStatuses.length).toBeGreaterThanOrEqual(1);
    const saleIds = new Set(
      await Promise.all(okSaleStatuses.map(async (r) => ((await r.json()) as { id: string }).id)),
    );
    expect(saleIds.size).toBe(1);

    const purchaseKey = 'race-purchase-idem-001';
    const purchaseBody = JSON.stringify({
      supplierId,
      voucherType: '01',
      series: 'FR01',
      correlativo: 1,
      issueDate: today,
      currency: 'PEN',
      amount: '118.00',
      includesIgv: true,
      isCreditFiscal: true,
      paymentCondition: 'cash',
    });

    const purchaseResponses = await Promise.all([
      fetch(`${baseUrl}/api/v1/purchases`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, purchaseKey),
        body: purchaseBody,
      }),
      fetch(`${baseUrl}/api/v1/purchases`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, purchaseKey),
        body: purchaseBody,
      }),
    ]);

    for (const r of purchaseResponses) {
      expect(r.status).toBeLessThan(500);
    }
    const okPurchaseStatuses = purchaseResponses.filter(
      (r) => r.status === 200 || r.status === 201,
    );
    expect(okPurchaseStatuses.length).toBeGreaterThanOrEqual(1);
    const purchaseIds = new Set(
      await Promise.all(
        okPurchaseStatuses.map(
          async (r) => ((await r.json()) as { purchase: { id: string } }).purchase.id,
        ),
      ),
    );
    expect(purchaseIds.size).toBe(1);
  });

  it('prevents overpayment on overlapping batch payments and issues unique sequential RP receipt numbers', async () => {
    const createCreditSale = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: authJsonHeaders(tokenAdminA),
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        voucherSeriesId: boletaSeriesId,
        counterpartyId: customerId,
        currency: 'PEN',
        amount: '100.00',
        includesIgv: true,
        paymentCondition: 'credit',
        creditDueDate: dueDatePlus30,
        installmentCount: 1,
        installments: [{ dueDate: dueDatePlus30, amount: '100.00' }],
      }),
    });
    expect(createCreditSale.status).toBe(201);
    const creditSale = (await createCreditSale.json()) as {
      id: string;
      obligations?: Array<{ id: string }>;
    };

    const saleDetailRes = await fetch(`${baseUrl}/api/v1/sales/${creditSale.id}`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    const saleDetail = (await saleDetailRes.json()) as { obligations: Array<{ id: string }> };
    const obligationId = saleDetail.obligations[0]?.id;
    expect(obligationId).toBeTruthy();

    // Two overlapping batch payments trying to collect the full 100.00
    const batchResults = await Promise.all([
      fetch(`${baseUrl}/api/v1/obligations/batch-payments`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, 'race-batch-001'),
        body: JSON.stringify({
          kind: 'receivable',
          counterpartyId: customerId,
          currency: 'PEN',
          paymentDate: today,
          allocationMode: 'fifo',
          obligationIds: [obligationId],
          parts: [
            { method: '003', accountId: bankAccountId, amount: '100.00', referenceNumber: 'OP-1' },
          ],
        }),
      }),
      fetch(`${baseUrl}/api/v1/obligations/batch-payments`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, 'race-batch-002'),
        body: JSON.stringify({
          kind: 'receivable',
          counterpartyId: customerId,
          currency: 'PEN',
          paymentDate: today,
          allocationMode: 'fifo',
          obligationIds: [obligationId],
          parts: [
            { method: '003', accountId: bankAccountId, amount: '100.00', referenceNumber: 'OP-2' },
          ],
        }),
      }),
    ]);

    for (const r of batchResults) {
      expect(r.status).toBeLessThan(500);
    }
    const succeededBatch = batchResults.filter((r) => r.status === 201);
    if (succeededBatch.length !== 1) {
      const details = await Promise.all(
        batchResults.map(async (r) => `${r.status}: ${await r.clone().text()}`),
      );
      throw new Error(`Expected exactly 1 succeeded batch payment, got: ${details.join(' | ')}`);
    }
    expect(succeededBatch).toHaveLength(1);

    // Concurrent receipts on two separate sales must have unique sequential RP numbers
    const [s1, s2] = await Promise.all([
      fetch(`${baseUrl}/api/v1/sales`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA),
        body: JSON.stringify({
          origin: 'this_system',
          voucherType: '03',
          voucherSeriesId: boletaSeriesId,
          counterpartyId: customerId,
          currency: 'PEN',
          amount: '50.00',
          includesIgv: true,
          paymentCondition: 'cash',
        }),
      }).then((r) => r.json() as Promise<{ id: string }>),
      fetch(`${baseUrl}/api/v1/sales`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA),
        body: JSON.stringify({
          origin: 'this_system',
          voucherType: '03',
          voucherSeriesId: boletaSeriesId,
          counterpartyId: customerId,
          currency: 'PEN',
          amount: '60.00',
          includesIgv: true,
          paymentCondition: 'cash',
        }),
      }).then((r) => r.json() as Promise<{ id: string }>),
    ]);

    const [p1, p2] = await Promise.all([
      fetch(`${baseUrl}/api/v1/payments`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, 'race-rp-001'),
        body: JSON.stringify({
          saleId: s1.id,
          method: '003',
          accountId: bankAccountId,
          amount: '50.00',
          referenceNumber: 'RP-RACE-1',
        }),
      }),
      fetch(`${baseUrl}/api/v1/payments`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, 'race-rp-002'),
        body: JSON.stringify({
          saleId: s2.id,
          method: '003',
          accountId: bankAccountId,
          amount: '60.00',
          referenceNumber: 'RP-RACE-2',
        }),
      }),
    ]);

    expect(p1.status).toBe(201);
    expect(p2.status).toBe(201);
    const p1Json = (await p1.json()) as { receipt?: { receiptNumber: string } };
    const p2Json = (await p2.json()) as { receipt?: { receiptNumber: string } };
    expect(p1Json.receipt?.receiptNumber).toBeTruthy();
    expect(p2Json.receipt?.receiptNumber).toBeTruthy();
    expect(p1Json.receipt?.receiptNumber).not.toBe(p2Json.receipt?.receiptNumber);
  });

  it('prevents double cash-session open/close and keeps void vs payment consistent', async () => {
    const [open1, open2] = await Promise.all([
      fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, 'race-cash-open-1'),
        body: JSON.stringify({ accountId: cashBoxId, openingAmount: '100.00' }),
      }),
      fetch(`${baseUrl}/api/v1/cash-sessions/open`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, 'race-cash-open-2'),
        body: JSON.stringify({ accountId: cashBoxId, openingAmount: '100.00' }),
      }),
    ]);

    const openStatuses = [open1.status, open2.status].sort((a, b) => a - b);
    expect(openStatuses).toEqual([201, 409]);

    const winner = open1.status === 201 ? open1 : open2;
    const loser = open1.status === 409 ? open1 : open2;
    const session = (await winner.json()) as { id: string };
    const loserBody = (await loser.json()) as { openSessionId?: string };
    expect(loserBody.openSessionId).toBe(session.id);

    const closeCounts = createEmptyDenominationCounts();
    closeCounts.billetes['100'] = 1;
    const [close1, close2] = await Promise.all([
      fetch(`${baseUrl}/api/v1/cash-sessions/${session.id}/close`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, 'race-cash-close-1'),
        body: JSON.stringify({ denominationCounts: closeCounts, registerAdjustment: false }),
      }),
      fetch(`${baseUrl}/api/v1/cash-sessions/${session.id}/close`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, 'race-cash-close-2'),
        body: JSON.stringify({ denominationCounts: closeCounts, registerAdjustment: false }),
      }),
    ]);
    for (const r of [close1, close2]) {
      expect(r.status).toBeLessThan(500);
    }
    expect([close1.status, close2.status].filter((s) => s === 200)).toHaveLength(1);

    // Sale void vs payment race
    const saleRes = await fetch(`${baseUrl}/api/v1/sales`, {
      method: 'POST',
      headers: authJsonHeaders(tokenAdminA),
      body: JSON.stringify({
        origin: 'this_system',
        voucherType: '03',
        voucherSeriesId: boletaSeriesId,
        counterpartyId: customerId,
        currency: 'PEN',
        amount: '75.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }),
    });
    const sale = (await saleRes.json()) as { id: string };

    const [voidRes, payRes] = await Promise.all([
      fetch(`${baseUrl}/api/v1/sales/${sale.id}/void`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA),
        body: JSON.stringify({ reason: 'Carrera de prueba' }),
      }),
      fetch(`${baseUrl}/api/v1/payments`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, 'race-sale-void-pay'),
        body: JSON.stringify({
          saleId: sale.id,
          method: '003',
          accountId: bankAccountId,
          amount: '75.00',
          referenceNumber: 'SVP-1',
        }),
      }),
    ]);
    expect(voidRes.status).toBeLessThan(500);
    expect(payRes.status).toBeLessThan(500);
    expect([voidRes.status === 200, payRes.status === 201].filter(Boolean)).toHaveLength(1);

    // Purchase void vs pay race
    const purchaseRes = await fetch(`${baseUrl}/api/v1/purchases`, {
      method: 'POST',
      headers: authJsonHeaders(tokenAdminA),
      body: JSON.stringify({
        supplierId,
        voucherType: '01',
        series: 'FR02',
        correlativo: 1,
        issueDate: today,
        currency: 'PEN',
        amount: '80.00',
        includesIgv: true,
        isCreditFiscal: true,
        paymentCondition: 'cash',
      }),
    });
    const purchase = ((await purchaseRes.json()) as { purchase: { id: string } }).purchase;

    const [pVoidRes, pPayRes] = await Promise.all([
      fetch(`${baseUrl}/api/v1/purchases/${purchase.id}/void`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA),
        body: JSON.stringify({ reason: 'Carrera compra' }),
      }),
      fetch(`${baseUrl}/api/v1/purchases/${purchase.id}/pay`, {
        method: 'POST',
        headers: authJsonHeaders(tokenAdminA, 'race-pur-void-pay'),
        body: JSON.stringify({
          method: '003',
          accountId: bankAccountId,
          amount: '80.00',
          referenceNumber: 'PVP-1',
        }),
      }),
    ]);
    expect(pVoidRes.status).toBeLessThan(500);
    expect(pPayRes.status).toBeLessThan(500);
    // Purchase void can legally reverse an already-settled payment, or pay fails against voided
    const detailAfter = (await (
      await fetch(`${baseUrl}/api/v1/purchases/${purchase.id}`, {
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      })
    ).json()) as { status: string; payments: Array<{ status: string }> };
    if (detailAfter.status === 'voided') {
      expect(detailAfter.payments.every((p) => p.status !== 'settled')).toBe(true);
    }
  });
});
