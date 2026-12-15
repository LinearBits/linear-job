export const PHONE_CANDIDATE = /\+?\d[\d(). \t-]{7,}\d/;
export const PHONE_CANDIDATE_GLOBAL = new RegExp(PHONE_CANDIDATE.source, 'g');

function northAmerican(digits: string): string {
  return `+1 ${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
}

/**
 * The first phone number in `text`, in international form. A number without a
 * country code is read as North American (the parser's default region); one
 * with a `+` prefix keeps its own grouping.
 */
export function extractPhone(text: string): string {
  for (const match of text.matchAll(PHONE_CANDIDATE_GLOBAL)) {
    const candidate = match[0].trim();
    const digits = candidate.replace(/\D/g, '');
    if (candidate.startsWith('+')) {
      if (digits.length < 8 || digits.length > 15) continue;
      if (digits.length === 11 && digits.startsWith('1')) return northAmerican(digits.slice(1));
      return `+${candidate.slice(1).replace(/[().]/g, ' ').replace(/\s+/g, ' ').trim()}`;
    }
    if (digits.length === 11 && digits.startsWith('1') && /^[2-9]/.test(digits.slice(1))) {
      return northAmerican(digits.slice(1));
    }
    if (digits.length === 10 && /^[2-9]\d{2}[2-9]/.test(digits)) return northAmerican(digits);
  }
  return '';
}
