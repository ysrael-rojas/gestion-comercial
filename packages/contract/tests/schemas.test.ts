import { describe, expect, it } from 'vitest';
import {
  BatchPayObligationsBodySchema,
  CreatePurchaseBodySchema,
  CreateSaleBodySchema,
  GetReportQuerySchema,
  HealthLiveResponseSchema,
  HealthReadyResponseSchema,
  IsoDateSchema,
  MAX_CUSTOM_REPORT_RANGE_DAYS,
  MoneyStringSchema,
  NonNegativeMoneyStringSchema,
  PositiveMoneyStringSchema,
  SafeLogoUrlSchema,
  StartReportExportBodySchema,
} from '../src/index.js';

const SAMPLE_UUID = '00000000-0000-4000-8000-000000000001';

describe('common & config schemas', () => {
  it('validates MoneyStringSchema, NonNegativeMoneyStringSchema, PositiveMoneyStringSchema and IsoDateSchema', () => {
    expect(MoneyStringSchema.safeParse('125.50').success).toBe(true);
    expect(MoneyStringSchema.safeParse('-10.00').success).toBe(true);
    expect(MoneyStringSchema.safeParse('abc').success).toBe(false);

    expect(NonNegativeMoneyStringSchema.safeParse('0.00').success).toBe(true);
    expect(NonNegativeMoneyStringSchema.safeParse('-10.00').success).toBe(false);
    expect(PositiveMoneyStringSchema.safeParse('0.00').success).toBe(false);
    expect(PositiveMoneyStringSchema.safeParse('10.00').success).toBe(true);

    expect(IsoDateSchema.safeParse('2026-12-30').success).toBe(true);
    expect(IsoDateSchema.safeParse('30-12-2026').success).toBe(false);
  });

  it('allows safe logo URLs and rejects javascript:/data:/protocol-relative URLs', () => {
    expect(SafeLogoUrlSchema.safeParse('').success).toBe(true);
    expect(SafeLogoUrlSchema.safeParse('/logos/bodega.png').success).toBe(true);
    expect(SafeLogoUrlSchema.safeParse('https://cdn.example.com/logo.png').success).toBe(true);

    expect(SafeLogoUrlSchema.safeParse('javascript:alert(1)').success).toBe(false);
    expect(SafeLogoUrlSchema.safeParse('data:image/svg+xml,<svg/>').success).toBe(false);
    expect(SafeLogoUrlSchema.safeParse('//evil.example.com/logo.png').success).toBe(false);
  });
});

describe('report range schemas', () => {
  it('accepts ranges up to MAX_CUSTOM_REPORT_RANGE_DAYS and rejects reversed or oversized ranges', () => {
    expect(MAX_CUSTOM_REPORT_RANGE_DAYS).toBe(366);
    expect(
      GetReportQuerySchema.safeParse({
        preset: 'custom',
        from: '2026-01-01',
        to: '2026-12-31',
      }).success,
    ).toBe(true);

    expect(
      GetReportQuerySchema.safeParse({
        preset: 'custom',
        from: '2026-05-10',
        to: '2026-05-01',
      }).success,
    ).toBe(false);

    expect(
      GetReportQuerySchema.safeParse({
        preset: 'custom',
        from: '2025-01-01',
        to: '2026-01-03',
      }).success,
    ).toBe(false);

    expect(
      StartReportExportBodySchema.safeParse({
        format: 'xlsx',
        preset: 'custom',
        from: '2024-01-01',
        to: '2025-01-02',
      }).success,
    ).toBe(false);
  });
});

describe('health schemas', () => {
  it('validates live and ready probe payloads', () => {
    expect(
      HealthLiveResponseSchema.safeParse({
        status: 'ok',
        timestamp: '2026-12-30T12:00:00.000Z',
      }).success,
    ).toBe(true);

    expect(
      HealthReadyResponseSchema.safeParse({
        status: 'ok',
        db: 'up',
        jobs: 'up',
        timestamp: '2026-12-30T12:00:00.000Z',
      }).success,
    ).toBe(true);

    expect(
      HealthReadyResponseSchema.safeParse({
        status: 'ok',
        db: 'up',
        jobs: 'unknown',
        timestamp: '2026-12-30T12:00:00.000Z',
      }).success,
    ).toBe(false);
  });
});

describe('document and batch payment schemas', () => {
  it('accepts valid sale, purchase, and batch payment payloads', () => {
    expect(
      CreateSaleBodySchema.safeParse({
        origin: 'this_system',
        voucherType: '03',
        voucherSeriesId: SAMPLE_UUID,
        counterpartyId: SAMPLE_UUID,
        currency: 'PEN',
        amount: '118.00',
        includesIgv: true,
        paymentCondition: 'cash',
      }).success,
    ).toBe(true);

    expect(
      CreatePurchaseBodySchema.safeParse({
        supplierId: SAMPLE_UUID,
        voucherType: '01',
        series: 'F001',
        correlativo: 45,
        issueDate: '2026-12-30',
        currency: 'PEN',
        amount: '236.00',
        includesIgv: true,
        isCreditFiscal: true,
        paymentCondition: 'cash',
      }).success,
    ).toBe(true);

    expect(
      BatchPayObligationsBodySchema.safeParse({
        kind: 'receivable',
        counterpartyId: SAMPLE_UUID,
        currency: 'PEN',
        paymentDate: '2026-12-30',
        allocationMode: 'fifo',
        obligationIds: [SAMPLE_UUID],
        parts: [
          {
            method: '008',
            accountId: SAMPLE_UUID,
            amount: '100.00',
          },
        ],
      }).success,
    ).toBe(true);
  });

  it('rejects empty batch payment parts', () => {
    expect(
      BatchPayObligationsBodySchema.safeParse({
        kind: 'receivable',
        counterpartyId: SAMPLE_UUID,
        currency: 'PEN',
        paymentDate: '2026-12-30',
        allocationMode: 'fifo',
        obligationIds: [SAMPLE_UUID],
        parts: [],
      }).success,
    ).toBe(false);
  });
});
