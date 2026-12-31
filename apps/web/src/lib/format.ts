/**
 * Utilidades de formato comercial para Perú (Lima UTC-5, miles con coma y punto decimal).
 */

export function formatMoneyNumber(amount: string | number): string {
  const numeric = typeof amount === 'number' ? amount : Number.parseFloat(amount);
  if (!Number.isFinite(numeric)) {
    return typeof amount === 'string' ? amount : '0.00';
  }
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numeric);
}

export function currencySymbol(currency: string): string {
  return currency.trim() === 'USD' ? 'US$' : 'S/';
}

export function formatMoney(amount: string | number, currency: string = 'PEN'): string {
  const numeric = typeof amount === 'number' ? amount : Number.parseFloat(amount);
  const symbol = currencySymbol(currency);
  if (!Number.isFinite(numeric)) {
    return `${symbol} ${String(amount)}`;
  }
  const sign = numeric < 0 ? '-' : '';
  return `${sign}${symbol} ${formatMoneyNumber(Math.abs(numeric))}`;
}

export function formatPen(amount: string | number): string {
  return formatMoney(amount, 'PEN');
}

export function formatLimaTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatLimaDateTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat('es-PE', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatDisplayDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) {
    return isoDate;
  }
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatIgvPercentageLabel(rate: string): string {
  const numeric = Number.parseFloat(rate);
  if (!Number.isFinite(numeric)) {
    return '18%';
  }
  return `${(numeric * 100).toFixed(2).replace(/\.00$/, '')}%`;
}
