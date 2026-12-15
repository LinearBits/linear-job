export type FormatMoneyOptions = {
  /** Use compact notation (`$120K`). Default true. */
  compact?: boolean;
  /** `auto` picks 0 or 1 fraction digit from magnitude; a number fixes digits. Default `auto`. */
  maxFractionDigits?: number | 'auto';
  locale?: string;
};

function magnitudeStep(value: number): number {
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return 1_000_000_000;
  if (abs >= 1_000_000) return 1_000_000;
  if (abs >= 1_000) return 1_000;
  return 1;
}

function resolveMaxFractionDigits(value: number, mode: number | 'auto'): number {
  if (mode !== 'auto') return mode;
  const magnitude = magnitudeStep(value);
  return Number.isInteger(value / magnitude) ? 0 : 1;
}

/** Compact currency for job cards, salary insights, and detail rails. */
export function formatMoney(
  value: number,
  currency?: string,
  opts: FormatMoneyOptions = {},
): string {
  const { compact = true, maxFractionDigits = 'auto', locale = 'en-US' } = opts;
  // A missing or broken amount reads as unknown, never "$NaN" or "$∞".
  if (!Number.isFinite(value)) return '—';
  const currencyCode = currency?.trim().toUpperCase();
  let safeLocale: string;
  try {
    safeLocale = Intl.getCanonicalLocales(locale)[0] ?? 'en-US';
  } catch {
    safeLocale = 'en-US';
  }
  try {
    return new Intl.NumberFormat(safeLocale, {
      ...(currencyCode ? { style: 'currency', currency: currencyCode } : {}),
      ...(compact ? { notation: 'compact' as const } : {}),
      minimumFractionDigits: 0,
      maximumFractionDigits: resolveMaxFractionDigits(value, maxFractionDigits),
    }).format(value);
  } catch {
    return `${currencyCode ? `${currencyCode} ` : ''}${value.toLocaleString(safeLocale, { maximumFractionDigits: 2 })}`;
  }
}
