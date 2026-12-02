export const BUSINESS_TIMEZONE = 'America/Lima' as const;

const limaDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Devuelve la fecha de negocio local en America/Lima con formato YYYY-MM-DD,
 * independientemente de la zona horaria del proceso o del cliente.
 */
export function businessDate(occurredAt: Date = new Date()): string {
  return limaDateFormatter.format(occurredAt);
}
