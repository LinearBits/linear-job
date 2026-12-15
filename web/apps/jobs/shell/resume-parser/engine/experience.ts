import type { ParsedExperience } from '../lib/types';
import { normalizeDate } from './dates';
import { casefold, unique } from './text';
import {
  cleanLine,
  DATE_RANGE,
  DATE_RANGE_ALL,
  isBullet,
  isLocation,
  ROLE_WORDS,
  withoutLocationPrefix,
} from './patterns';
import type { NlpAnnotations } from './entities';

/** A bullet under an entry's header describes the entry; with no header above, it is the entry. */
function describesEntry(line: string, above: readonly string[]): boolean {
  return isBullet(line) && above.some((prior) => prior.trim() !== '' && !isBullet(prior));
}

function entryBlocks(lines: readonly string[]): string[][] {
  const blocks: string[][] = [];
  let current: string[] = [];
  let hasDate = false;
  let previousWasBullet = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (current.length > 0) {
        blocks.push(current);
        current = [];
        hasDate = false;
        previousWasBullet = false;
      }
      continue;
    }
    const lineHasDate = !describesEntry(raw, current) && DATE_RANGE.test(line);
    const startsNewAfterBullets =
      current.length > 0 && hasDate && previousWasBullet && !isBullet(raw);
    if (current.length > 0 && ((hasDate && lineHasDate) || startsNewAfterBullets)) {
      blocks.push(current);
      current = [];
      hasDate = false;
    }
    current.push(raw);
    hasDate = hasDate || lineHasDate;
    previousWasBullet = isBullet(raw);
  }
  if (current.length > 0) blocks.push(current);
  return blocks;
}

export function datesAndResidual(lines: readonly string[]): {
  readonly startDate: string;
  readonly endDate: string;
  readonly current: boolean;
  readonly residual: string[];
} {
  let startDate = '';
  let endDate = '';
  let current = false;
  const residual: string[] = [];
  for (const [index, line] of lines.entries()) {
    const match = describesEntry(line, lines.slice(0, index)) ? null : DATE_RANGE.exec(line);
    if (match?.groups && !startDate) {
      startDate = normalizeDate(match.groups['start'] ?? '');
      endDate = normalizeDate(match.groups['end'] ?? '');
      current = endDate === 'Present';
      const cleaned = cleanLine(line.replace(DATE_RANGE_ALL, '').replace(/\(\s*\)|\[\s*\]/g, ''));
      if (cleaned) residual.push((isBullet(line) ? '- ' : '') + cleaned);
    } else {
      residual.push(line);
    }
  }
  return { startDate, endDate, current, residual };
}

/** "Software Engineer, Google" is a role and a company; "Austin, TX" stays one value. */
function splitRoleFromCompany(header: string): string[] {
  const parts = header.split(',').map((part) => part.trim());
  const [left = '', right = ''] = parts;
  if (parts.length !== 2 || !left || !right) return [header];
  return ROLE_WORDS.test(left) === ROLE_WORDS.test(right) ? [header] : [left, right];
}

function isLocationHeader(value: string): boolean {
  return isLocation(value) && !ROLE_WORDS.test(value);
}

/** A short line that is no role, place or sentence: a company named on a line of its own. */
function namesCompany(value: string): boolean {
  if (ROLE_WORDS.test(value) || isLocation(value) || value.split(/\s+/).length > 5) return false;
  return !/[.!?]$/.test(value) || /\b\p{Lu}[\p{L}.]{0,4}\.$/u.test(value);
}

function expandHeader(headers: readonly string[]): string[] {
  const expanded: string[] = [];
  const singleHeader = headers.length === 1;
  for (const header of headers) {
    const at = /^(.+?)\s+(?:at|@)\s+(.+)$/i.exec(header);
    if (at && (singleHeader || ROLE_WORDS.test(at[1] ?? ''))) {
      expanded.push((at[1] ?? '').trim(), (at[2] ?? '').trim());
      continue;
    }
    const parts = header
      .split(/\s*\|\s*|\s+(?:—|–|-)\s+/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (parts.length > 1 && (singleHeader || parts.some((part) => ROLE_WORDS.test(part)))) {
      expanded.push(...parts);
    } else {
      expanded.push(header);
    }
  }
  // With "Director, Engineering" above "Globex", the line of its own is the company.
  return expanded.some(namesCompany) ? expanded : expanded.flatMap(splitRoleFromCompany);
}

export function parseExperience(
  lines: readonly string[],
  annotations: NlpAnnotations,
): ParsedExperience[] {
  const entries: ParsedExperience[] = [];
  const organizations = annotations.entities
    .filter((entity) => entity.label === 'ORG')
    .map((entity) => entity.text);
  for (const block of entryBlocks(lines)) {
    const { startDate, endDate, current, residual } = datesAndResidual(block);
    const highlights = residual.filter(isBullet).map(cleanLine);
    let headers = expandHeader(
      residual.filter((line) => !isBullet(line) && cleanLine(line)).map(cleanLine),
    );

    let location = '';
    const locationHeader = headers.find(isLocationHeader);
    if (locationHeader !== undefined) {
      location = withoutLocationPrefix(locationHeader);
      const index = headers.indexOf(locationHeader);
      headers = [...headers.slice(0, index), ...headers.slice(index + 1)];
    }

    let role = headers.find((value) => ROLE_WORDS.test(value)) ?? '';
    let company =
      headers.find(
        (value) =>
          value !== role &&
          organizations.some(
            (organization) =>
              casefold(value).includes(casefold(organization)) ||
              casefold(organization).includes(casefold(value)),
          ),
      ) ?? '';
    if (!company) company = headers.find((value) => value !== role) ?? '';
    if (!role && headers.length > 0) {
      role = headers[0] ?? '';
      if (role === company && headers.length > 1) role = headers[1] ?? '';
    }
    if (role || company || highlights.length > 0) {
      entries.push({
        company,
        role,
        location,
        startDate,
        endDate,
        current,
        highlights: unique(highlights),
      });
    }
  }
  return entries;
}
