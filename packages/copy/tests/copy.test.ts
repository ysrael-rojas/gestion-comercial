import { describe, expect, it } from 'vitest';
import { findForbiddenTerms } from '../src/forbidden-terms.js';
import { GLOSSARY, ROLE_LABELS, UI_COPY } from '../src/glossary.js';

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
    const entries = collectStrings({ GLOSSARY, ROLE_LABELS, UI_COPY });
    expect(entries.length).toBeGreaterThan(0);

    const violations = entries
      .map(({ path, text }) => ({ path, text, hits: findForbiddenTerms(text) }))
      .filter((entry) => entry.hits.length > 0);

    expect(violations).toEqual([]);
  });
});
