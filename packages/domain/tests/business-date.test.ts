import { describe, expect, it } from 'vitest';
import { BUSINESS_TIMEZONE, businessDate } from '../src/business-date.js';

describe('businessDate', () => {
  it('fixes the timezone to America/Lima', () => {
    expect(BUSINESS_TIMEZONE).toBe('America/Lima');
  });

  it('maps 23:40 Lima (04:40 UTC next day) to the Lima local business date', () => {
    const utcMoment = new Date('2026-12-02T04:40:00.000Z');
    expect(businessDate(utcMoment)).toBe('2026-12-01');
  });

  it('maps 00:05 Lima (05:05 UTC same day) to the new Lima local business date', () => {
    const utcMoment = new Date('2026-12-02T05:05:00.000Z');
    expect(businessDate(utcMoment)).toBe('2026-12-02');
  });
});
