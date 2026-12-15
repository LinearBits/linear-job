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
 * and "85 000" read as thousands. A range ("120-150k") counts its low end.
 */
export function parseAmount(text: string): number {
  const match =
    /(\d[\d.,'\s\u00a0]*?)\s*([km])?(?:\s*[-–—]\s*\d[\d.,'\s\u00a0]*?\s*([km])?)?\s*(?:[^\d.,\s].*)?$/i.exec(
      text.trim(),
    );
  if (!match) return 0;
  const value = parseNumber(match[1]!.trim());
  const suffix = (match[2] ?? match[3] ?? '').toLowerCase();
  const scaled = value * (SCALE[suffix] ?? 1);
  return Number.isFinite(scaled) && scaled > 0 ? scaled : 0;
}
