export const FORBIDDEN_UI_TERMS = [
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
] as const;

export const FORBIDDEN_VOSEO_TERMS = [
  'revisá',
  'podés',
  'tenés',
  'numerás',
  'cobrás',
  'aceptás',
  'usás',
] as const;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function findForbiddenTerms(text: string): string[] {
  const lower = text.toLowerCase();
  const hits: string[] = [];

  for (const term of [...FORBIDDEN_UI_TERMS, ...FORBIDDEN_VOSEO_TERMS]) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, 'iu');
    if (pattern.test(lower)) {
      hits.push(term);
    }
  }

  return hits;
}
