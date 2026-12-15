import { describe, expect, it } from 'vitest';
import {
  calculateCashChange,
  distributePartsAcrossAllocations,
  formatPaymentReceiptNumber,
  previewFifoAllocations,
} from '../src/payment-receipts.js';

describe('payment-receipts domain helpers', () => {
  it('formats sequential payment receipt numbers as RP-XXXXXX', () => {
    expect(formatPaymentReceiptNumber(1)).toBe('RP-000001');
    expect(formatPaymentReceiptNumber(42)).toBe('RP-000042');
    expect(formatPaymentReceiptNumber(123456)).toBe('RP-123456');
    expect(() => formatPaymentReceiptNumber(0)).toThrow(RangeError);
    expect(() => formatPaymentReceiptNumber(-3)).toThrow(RangeError);
    expect(() => formatPaymentReceiptNumber(1.5)).toThrow(RangeError);
  });

  it('calculates exact and non-zero cash change cleanly and rejects under-tendered cash', () => {
    expect(calculateCashChange('40.00', '40.00')).toEqual({
      tendered: '40.00',
      change: '0.00',
    });
    expect(calculateCashChange('35.50', '50.00')).toEqual({
      tendered: '50.00',
      change: '14.50',
    });
    expect(() => calculateCashChange('50.00', '40.00')).toThrow(RangeError);
  });

  it('previews FIFO allocations across single and multiple installments', () => {
    const obligations = [
      { id: 'ob-1', installmentNumber: 1, dueDate: '2026-12-01', remainingAmount: '100.00' },
      { id: 'ob-2', installmentNumber: 2, dueDate: '2026-12-15', remainingAmount: '100.00' },
      { id: 'ob-3', installmentNumber: 3, dueDate: '2026-12-30', remainingAmount: '100.00' },
    ];

    expect(previewFifoAllocations('60.00', obligations)).toEqual([
      {
        id: 'ob-1',
        installmentNumber: 1,
        dueDate: '2026-12-01',
        allocatedAmount: '60.00',
        remainingAfter: '40.00',
      },
    ]);

    expect(previewFifoAllocations('150.00', obligations)).toEqual([
      {
        id: 'ob-1',
        installmentNumber: 1,
        dueDate: '2026-12-01',
        allocatedAmount: '100.00',
        remainingAfter: '0.00',
      },
      {
        id: 'ob-2',
        installmentNumber: 2,
        dueDate: '2026-12-15',
        allocatedAmount: '50.00',
        remainingAfter: '50.00',
      },
    ]);
  });

  it('distributes single and split payment parts across multiple obligations deterministically', () => {
    expect(
      distributePartsAcrossAllocations(
        ['150.00'],
        [
          { obligationId: 'ob-1', amount: '100.00' },
          { obligationId: 'ob-2', amount: '50.00' },
        ],
      ),
    ).toEqual([
      { partIndex: 0, obligationId: 'ob-1', allocatedAmount: '100.00' },
      { partIndex: 0, obligationId: 'ob-2', allocatedAmount: '50.00' },
    ]);

    expect(
      distributePartsAcrossAllocations(
        ['120.00', '80.00'],
        [
          { obligationId: 'ob-1', amount: '70.00' },
          { obligationId: 'ob-2', amount: '80.00' },
          { obligationId: 'ob-3', amount: '50.00' },
        ],
      ),
    ).toEqual([
      { partIndex: 0, obligationId: 'ob-1', allocatedAmount: '70.00' },
      { partIndex: 0, obligationId: 'ob-2', allocatedAmount: '50.00' },
      { partIndex: 1, obligationId: 'ob-2', allocatedAmount: '30.00' },
      { partIndex: 1, obligationId: 'ob-3', allocatedAmount: '50.00' },
    ]);

    expect(() =>
      distributePartsAcrossAllocations(['100.00'], [{ obligationId: 'ob-1', amount: '90.00' }]),
    ).toThrow(RangeError);
    expect(() =>
      distributePartsAcrossAllocations(['0.00'], [{ obligationId: 'ob-1', amount: '0.00' }]),
    ).toThrow(RangeError);
  });
});
