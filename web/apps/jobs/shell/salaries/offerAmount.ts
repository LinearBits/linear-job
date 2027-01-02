/** The server's limit for a target bonus (annualBonusPct 0–300). */
export const MAX_BONUS_PCT = 300;

function parseNumber(token: string): number {
  const digits = token.replace(/[\s'\u00a0]/g, '');
  const lastDot = digits.lastIndexOf('.');
  const lastComma = digits.lastIndexOf(',');
  let normalized: string;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? '.' : ',';
    const group = decimal === '.' ? ',' : '.';
    normalized = digits.split(group).join('').replace(decimal, '.');
  } else if (lastDot >= 0) {
    normalized = /^\d{1,3}(\.\d{3})+$/.test(digits) ? digits.replace(/\./g, '') : digits;
  } else if (lastComma >= 0) {
    normalized = /^\d{1,3}(,\d{3})+$/.test(digits)
      ? digits.replace(/,/g, '')
      : digits.replace(',', '.');
  } else {
    normalized = digits;
  }
  return Number(normalized);
}

const SCALE: Readonly<Record<string, number>> = { k: 1_000, m: 1_000_000 };

/**
 * A typed amount: currency symbols ignored, "180k" and "1.2M" scaled, "85.000"
 * and "85 000" read as thousands. A range ("120-150k") counts its low end,
 * sharing the right suffix only for ungrouped shorthand ("120-150k", never "120,000-150k").
 * Negative or malformed values return 0.
 */
interface ParsedEndpoint {
  value: number;
  suffix: string;
  hasThousands: boolean;
}

const CURRENCY_PREFIX_RE =
  /^(?:(?:US|CA|AU|NZ|S|C|A)\$|[€£₹¥$]|USD|CAD|EUR|GBP|AUD|INR|NZD|SGD|CHF|SEK)\s*/i;
const CURRENCY_SUFFIX_RE = /(?:\s*(?:USD|CAD|EUR|GBP|AUD|INR|NZD|SGD|CHF|SEK|€|£|₹|¥|\$|%))+/gi;

function stripCurrencyMarkers(raw: string): string {
  return raw.trim().replace(CURRENCY_PREFIX_RE, '').replace(CURRENCY_SUFFIX_RE, '').trim();
}

function parseEndpoint(raw: string): ParsedEndpoint | null {
  let clean = stripCurrencyMarkers(raw);
  if (!clean || /^[-+]/.test(clean)) return null;
  clean = clean.replace(/\s+\+\s+.*$/, '').trim();
  const match = /^(\d[\d.,'\s\u00a0]*?)\s*([km])?$/i.exec(clean);
  if (!match) return null;
  const numPart = match[1]!.trim();
  if (!/\d$/.test(numPart)) return null;
  const compact = numPart.replace(/[\s'\u00a0]/g, '');
  if ((compact.match(/\./g)?.length ?? 0) > 1 && !/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(compact)) {
    return null;
  }
  if ((compact.match(/,/g)?.length ?? 0) > 1 && !/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(compact)) {
    return null;
  }
  const hasThousands =
    /^\d{1,3}(?:[.,'\s\u00a0]\d{3})+(?:[.,]\d+)?$/.test(numPart) || /\s'\d{3}/.test(numPart);
  const value = parseNumber(numPart);
  if (!Number.isFinite(value) || value <= 0) return null;
  return { value, suffix: (match[2] ?? '').toLowerCase(), hasThousands };
}

export function parseAmount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const withoutLeadingCurrency = trimmed.replace(CURRENCY_PREFIX_RE, '').trim();
  if (/^-/.test(withoutLeadingCurrency)) return 0;

  const rangeParts = withoutLeadingCurrency.split(/\s*[-–—]\s*/);
  if (rangeParts.length > 2) return 0;
  if (rangeParts.length === 2) {
    const left = parseEndpoint(rangeParts[0]!);
    const right = parseEndpoint(rangeParts[1]!);
    if (!left || !right) return 0;
    const sharedSuffix =
      !left.suffix && right.suffix && !left.hasThousands && left.value < 1000
        ? right.suffix
        : left.suffix;
    const scaled = left.value * (SCALE[sharedSuffix] ?? 1);
    return Number.isFinite(scaled) && scaled > 0 ? scaled : 0;
  }

  const single = parseEndpoint(withoutLeadingCurrency);
  if (!single) return 0;
  const scaled = single.value * (SCALE[single.suffix] ?? 1);
  return Number.isFinite(scaled) && scaled > 0 ? scaled : 0;
}
