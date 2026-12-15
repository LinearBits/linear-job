import { escapeRegExp } from '@linearbits/shared/escapeRegExp';

/** Python `str` semantics the parser rules were written against. */

export function splitLines(text: string): string[] {
  if (!text) return [];
  const lines = text.split(/\r\n|[\n\r\v\f\x85\u2028\u2029]/);
  if (/(?:\r\n|[\n\r\v\f\x85\u2028\u2029])$/.test(text)) lines.pop();
  return lines;
}

export function isUpper(value: string): boolean {
  return value === value.toUpperCase() && value !== value.toLowerCase();
}

export function isTitle(value: string): boolean {
  let cased = false;
  let previousCased = false;
  for (const character of value) {
    const upper = character !== character.toLowerCase();
    const lower = character !== character.toUpperCase();
    if (upper) {
      if (previousCased) return false;
      previousCased = true;
      cased = true;
    } else if (lower) {
      if (!previousCased) return false;
      previousCased = true;
      cased = true;
    } else {
      previousCased = false;
    }
  }
  return cased;
}

export function isLowerStart(value: string): boolean {
  const first = [...value][0] ?? '';
  return first !== first.toUpperCase() && first === first.toLowerCase();
}

export function stripChars(
  value: string,
  chars: string,
  side: 'both' | 'left' | 'right' = 'both',
): string {
  const set = new Set(chars);
  const characters = [...value];
  let start = 0;
  let end = characters.length;
  if (side !== 'right') while (start < end && set.has(characters[start] ?? '')) start += 1;
  if (side !== 'left') while (end > start && set.has(characters[end - 1] ?? '')) end -= 1;
  return characters.slice(start, end).join('');
}

export function casefold(value: string): string {
  return value.toLowerCase();
}

export function codePointLength(value: string): number {
  return [...value].length;
}

export function truncate(value: string, limit: number): string {
  const characters = [...value];
  return characters.length <= limit
    ? value
    : `${characters
        .slice(0, limit - 1)
        .join('')
        .trimEnd()}…`;
}

export function unique(values: Iterable<unknown>): string[] {
  const output: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const value = String(raw).trim();
    const key = casefold(value);
    if (value && !seen.has(key)) {
      seen.add(key);
      output.push(value);
    }
  }
  return output;
}

/** `str.split(sep, 1)`: everything before and after the first separator. */
export function splitOnce(value: string, separator: string): [string, string] | null {
  const index = value.indexOf(separator);
  return index < 0 ? null : [value.slice(0, index), value.slice(index + separator.length)];
}

export function normalizePhrase(value: string): string {
  return casefold(value.normalize('NFKC'))
    .replace(/[^\p{L}\p{N}_+#.]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ');
}

export { escapeRegExp };

const FULL_MATCH_CACHE = new WeakMap<RegExp, RegExp>();

/** `re.fullmatch`: the pattern must cover the whole string. */
export function fullMatch(pattern: RegExp, value: string): boolean {
  let anchored = FULL_MATCH_CACHE.get(pattern);
  if (!anchored) {
    anchored = new RegExp(`^(?:${pattern.source})$`, pattern.flags.replace(/[gy]/g, ''));
    FULL_MATCH_CACHE.set(pattern, anchored);
  }
  return anchored.test(value);
}
