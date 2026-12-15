import { isLowerStart } from './text';

const BULLET = /^\s*(?:[-*•●○■▪◦‣·\uf0b7]|\d+[.)])\s+/u;

/**
 * Repairs reading order lost during text extraction: joins words hyphenated
 * across a line break and folds a soft-wrapped continuation line (lower-case
 * start, not a bullet) back onto the line above.
 */
export function reflowLayout(text: string): string {
  const normalized = text
    .replace(/\u00a0/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/([\p{L}\p{N}_])-\n([\p{L}\p{N}_])/gu, '$1$2');

  const lines: string[] = [];
  for (const raw of normalized.split('\n')) {
    const line = raw.trimEnd().replace(/[ \t]{3,}/g, '  ');
    const stripped = line.trim();
    const previous = lines.length > 0 ? (lines[lines.length - 1] ?? '').trimEnd() : '';
    const continuation =
      previous !== '' &&
      stripped !== '' &&
      isLowerStart(stripped) &&
      !BULLET.test(line) &&
      !previous.endsWith(':');
    if (continuation) lines[lines.length - 1] = `${previous} ${stripped}`;
    else lines.push(line);
  }
  return lines.join('\n');
}
