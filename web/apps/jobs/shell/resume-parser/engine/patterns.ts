import { fullMatch, stripChars } from './text';

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE_VALUE = `(?:${MONTH}\\.?\\s+(?:19|20)\\d{2}|(?:0?[1-9]|1[0-2])[/.-](?:19|20)\\d{2}|(?:19|20)\\d{2}[/.-](?:0?[1-9]|1[0-2])|(?:19|20)\\d{2})`;
export const DATE_VALUE_RE = new RegExp(DATE_VALUE, 'i');
const DATE_RANGE_SOURCE = `\\b(?<start>${DATE_VALUE})\\s*(?:-|\\u2013|\\u2014|to|until)\\s*(?<end>${DATE_VALUE}|present|current|now|ongoing)\\b`;
export const DATE_RANGE = new RegExp(DATE_RANGE_SOURCE, 'i');
export const DATE_RANGE_ALL = new RegExp(DATE_RANGE_SOURCE, 'gi');
const BULLET = /^\s*(?:[-*•●○■▪◦‣·\uf0b7]|\d+[.)])\s+/u;
export const ROLE_WORDS =
  /\b(?:architect|analyst|consultant|designer|developer|director|engineer|founder|intern|lead|manager|officer|owner|president|product|professor|researcher|scientist|specialist|supervisor|technician|vice president)\b/i;

const LOCATION =
  /(?:location\s*:\s*)?(?:[\p{L}\p{N}_.' -]+,\s*[A-Z]{2}(?:\s+\d{5})?|[\p{L}\p{N}_.' -]+,\s*[\p{L}\p{N}_.' -]+|remote)/iu;
const LOCATION_PREFIX = /^location\s*:\s*/i;
const CLEAN_CHARS = ' \t|—–-·•,';

export function isBullet(value: string): boolean {
  return BULLET.test(value);
}

export function cleanLine(value: string): string {
  return stripChars(value.replace(BULLET, '').trim(), CLEAN_CHARS);
}

export function nonEmpty(lines: readonly string[]): string[] {
  return lines.map(cleanLine).filter(Boolean);
}

export function isLocation(value: string): boolean {
  return fullMatch(LOCATION, value);
}

export function withoutLocationPrefix(value: string): string {
  return value.replace(LOCATION_PREFIX, '').trim();
}
