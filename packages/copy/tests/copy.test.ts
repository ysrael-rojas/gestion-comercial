import { describe, expect, it } from 'vitest';
import { findForbiddenTerms } from '../src/forbidden-terms.js';
import {
  ACCOUNT_KIND_LABELS,
  AGING_BUCKET_LABELS,
  DASHBOARD_MOVEMENT_ACTION_LABELS,
  DOCUMENT_ORIGIN_LABELS,
  DOCUMENT_STATUS_LABELS,
  DOCUMENT_TYPE_LABELS,
  GLOSSARY,
  LEDGER_DIRECTION_LABELS,
  LEDGER_PAYMENT_CONTEXT_LABELS,
  LEDGER_SOURCE_LABELS,
  LEGAL_THRESHOLD_LABELS,
  NUMBERING_MODE_LABELS,
  OBLIGATION_STATUS_LABELS,
  OUTGOING_PAYMENT_STATUS_LABELS,
  PAYMENT_CONDITION_LABELS,
  PAYMENT_STATUS_LABELS,
  PURCHASE_PAYMENT_STATUS_LABELS,
  REPORT_PRESET_LABELS,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  SALE_PAYMENT_STATUS_LABELS,
  SUNAT_STATUS_LABELS,
  TAX_REGIME_LABELS,
  UI_COPY,
  VOUCHER_TYPE_LABELS,
} from '../src/glossary.js';

function collectStrings(value: unknown, path = ''): Array<{ path: string; text: string }> {
  if (typeof value === 'string') {
    return [{ path, text: value }];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, idx) => collectStrings(item, `${path}[${idx}]`));
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, val]) =>
      collectStrings(val, path ? `${path}.${key}` : key),
    );
  }
  return [];
}

describe('packages/copy glossary & Peru Spanish guardrails', () => {
  it('contains zero forbidden accounting jargon or rioplatense voseo in user-facing copy', () => {
    const entries = collectStrings({
      ACCOUNT_KIND_LABELS,
      AGING_BUCKET_LABELS,
      DASHBOARD_MOVEMENT_ACTION_LABELS,
      DOCUMENT_ORIGIN_LABELS,
      DOCUMENT_STATUS_LABELS,
      DOCUMENT_TYPE_LABELS,
      GLOSSARY,
      LEDGER_DIRECTION_LABELS,
      LEDGER_PAYMENT_CONTEXT_LABELS,
      LEDGER_SOURCE_LABELS,
      LEGAL_THRESHOLD_LABELS,
      NUMBERING_MODE_LABELS,
      OBLIGATION_STATUS_LABELS,
      OUTGOING_PAYMENT_STATUS_LABELS,
      PAYMENT_CONDITION_LABELS,
      PAYMENT_STATUS_LABELS,
      PURCHASE_PAYMENT_STATUS_LABELS,
      REPORT_PRESET_LABELS,
      ROLE_DESCRIPTIONS,
      ROLE_LABELS,
      SALE_PAYMENT_STATUS_LABELS,
      SUNAT_STATUS_LABELS,
      TAX_REGIME_LABELS,
      UI_COPY,
      VOUCHER_TYPE_LABELS,
    });
    expect(entries.length).toBeGreaterThan(0);

    const violations = entries
      .map(({ path, text }) => ({ path, text, hits: findForbiddenTerms(text) }))
      .filter((entry) => entry.hits.length > 0);

    expect(violations).toEqual([]);
  });
});
