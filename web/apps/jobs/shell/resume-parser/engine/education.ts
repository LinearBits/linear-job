import type { ParsedEducation } from '../lib/types';
import { normalizeDate } from './dates';
import { casefold, codePointLength, fullMatch, splitOnce, stripChars, unique } from './text';
import { cleanLine, DATE_VALUE_RE, isBullet, isLocation } from './patterns';
import { datesAndResidual } from './experience';
import type { NlpAnnotations } from './entities';

const DEGREE_SOURCE =
  "\\b(?:associate(?:'s)?|bachelor(?:'s)?|master(?:'s)?|doctorate|ph\\.?d\\.?|m\\.?b\\.?a\\.?|b\\.?b\\.?a\\.?|b\\.?s\\.?c?\\.?|b\\.?a\\.?|m\\.?s\\.?c?\\.?|m\\.?a\\.?|b\\.?eng\\.?|m\\.?eng\\.?|b\\.?tech\\.?|m\\.?tech\\.?|ll\\.?b\\.?|ll\\.?m\\.?|higher diploma|postgraduate diploma|diploma|nanodegree)\\b";
const DEGREE = new RegExp(DEGREE_SOURCE, 'i');
const DEGREE_AT_START = new RegExp(`^${DEGREE_SOURCE}`, 'i');
const INSTITUTION = /\b(?:academy|college|conservatory|institute|school|university)\b/i;
const SEPARATOR = /\s*[—–]\s*|\s+\|\s+|\s+-\s+/;
const YEAR_ALL = /\b(?:19|20)\d{2}\b/g;
const TRAILING_YEAR = /\s*\((?:19|20)\d{2}\)\s*$/;
// "Boston, MA" and "Oxford, MS 38677" end in a state code; "Stanford, MS Statistics" does not.
const STATE_CODE = /,\s*(?:MA|MS)\b(?!\.?\s*\p{L})/gu;

function mentionsDegree(value: string): boolean {
  return DEGREE.test(value.replace(STATE_CODE, ','));
}

function educationBlocks(lines: readonly string[]): string[][] {
  const blocks: string[][] = [];
  let current: string[] = [];
  let hasDegree = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (current.length > 0) {
        blocks.push(current);
        current = [];
        hasDegree = false;
      }
      continue;
    }
    const startsDegree = DEGREE_AT_START.test(cleanLine(raw));
    if (current.length > 0 && (isBullet(raw) || (startsDegree && hasDegree))) {
      blocks.push(current);
      current = [];
      hasDegree = false;
    }
    current.push(raw);
    if (mentionsDegree(line)) hasDegree = true;
  }
  if (current.length > 0) blocks.push(current);
  return blocks;
}

function blockYear(block: readonly string[]): string {
  for (const line of [...block].reverse()) {
    const found = line.match(YEAR_ALL);
    if (found && found.length > 0) return found[found.length - 1] ?? '';
  }
  return '';
}

function firstContained(candidates: readonly string[], text: string): string {
  const folded = casefold(text);
  for (const candidate of candidates) {
    const cleaned = candidate.trim();
    if (cleaned && !cleaned.includes('\n') && folded.includes(casefold(cleaned))) return cleaned;
  }
  return '';
}

function isMeaningfulSpan(value: string): boolean {
  const cleaned = value.trim();
  return codePointLength(cleaned) >= 2 && !cleaned.includes('\n') && /\p{L}/u.test(cleaned);
}

function longestContained(candidates: readonly string[], text: string): string {
  const folded = casefold(text);
  let best = '';
  for (const candidate of candidates) {
    const cleaned = candidate.trim();
    if (!isMeaningfulSpan(cleaned)) continue;
    if (folded.includes(casefold(cleaned)) && cleaned.length > best.length) best = cleaned;
  }
  return best;
}

function bestDegreeEntity(candidates: readonly string[], degreeLine: string, left: string): string {
  const folded = casefold(left || degreeLine);
  let best = '';
  for (const candidate of candidates) {
    const cleaned = candidate.trim();
    if (!isMeaningfulSpan(cleaned) || !folded.includes(casefold(cleaned))) continue;
    if (!DEGREE.test(cleaned)) continue;
    if (cleaned.length > best.length) best = cleaned;
  }
  return best;
}

function bestFieldEntity(
  candidates: readonly string[],
  degreeLine: string,
  left: string,
  splitField: string,
): string {
  // Only spans left of the institution separator: blocks "/" from "ITI / Ministry…"
  // and a country from the location tail.
  const best = longestContained(candidates, left || degreeLine);
  if (!best) return '';
  if (
    splitField &&
    splitField.length > best.length &&
    casefold(splitField).includes(casefold(best))
  ) {
    return '';
  }
  if (isLocation(best.trim())) return '';
  return best;
}

function splitOnSeparator(value: string): [string, string] {
  const match = SEPARATOR.exec(value);
  if (!match) return [value.trim(), ''];
  return [value.slice(0, match.index).trim(), value.slice(match.index + match[0].length).trim()];
}

function institutionFromRight(value: string): string {
  const cleaned = stripChars(value.replace(TRAILING_YEAR, '').trim(), ' ,-');
  const parts = splitOnce(cleaned, ',');
  return parts ? stripChars(parts[0].trim(), ' ,-') : cleaned;
}

function educationDate(value: string): string {
  const cleaned = stripChars(value.trim(), ' ,|-–—').replace(
    /^(?:expected(?:\s+graduation)?|graduated|graduation)\s*:?[ ]*/i,
    '',
  );
  if (!fullMatch(DATE_VALUE_RE, cleaned)) return '';
  return normalizeDate(cleaned);
}

function educationInstitutionCandidate(value: string, degreeLine: string): string {
  if (value === degreeLine || isLocation(value) || educationDate(value)) return '';
  const candidate = institutionFromRight(value);
  if (!candidate || DEGREE.test(candidate)) return '';
  return candidate;
}

function educationLocation(values: readonly string[], institution: string): string {
  for (const value of values) {
    const cleaned = value.replace(TRAILING_YEAR, '').trim();
    const start = casefold(cleaned).indexOf(casefold(institution));
    if (start < 0) continue;
    const tail = stripChars(cleaned.slice(start + institution.length).trim(), ' ,|-–—');
    if (
      tail &&
      codePointLength(tail) <= 120 &&
      isLocation(tail) &&
      !/\b(?:gpa|grade|honou?rs?|cum laude)\b/i.test(tail)
    ) {
      return tail;
    }
  }
  return '';
}

function uniqueContained(candidates: readonly string[], text: string): string[] {
  const folded = casefold(text);
  return unique(
    candidates
      .map((value) => value.trim())
      .filter((value) => value && folded.includes(casefold(value))),
  );
}

function splitDegreeField(value: string): [string, string] {
  if (!value) return ['', ''];
  // A trailing graduation year is the entry's date, not its field of study.
  const withoutYear = value.replace(/,\s*(?:19|20)\d{2}\s*$/, '');
  const parts = splitOnce(withoutYear, ',');
  if (parts) return [stripChars(parts[0].trim(), ' ,-'), stripChars(parts[1].trim(), ' ,-')];
  const match = /\s+in\s+(.+)$/i.exec(withoutYear) ?? /\s+of\s+(.+)$/i.exec(withoutYear);
  if (match) {
    return [
      stripChars(withoutYear.slice(0, match.index).trim(), ' ,-'),
      stripChars((match[1] ?? '').trim(), ' ,-'),
    ];
  }
  return [stripChars(withoutYear.trim(), ' ,-'), ''];
}

export function parseEducation(
  lines: readonly string[],
  annotations: NlpAnnotations,
): { readonly entries: ParsedEducation[]; readonly warnings: string[] } {
  const ofLabel = (labels: readonly string[]) =>
    annotations.entities
      .filter((entity) => labels.includes(entity.label))
      .map((entity) => entity.text);
  const degreeEntities = ofLabel(['DEGREE']);
  const fieldEntities = ofLabel(['FIELD']);
  const institutionEntities = ofLabel(['INSTITUTION', 'ORG']);
  const locationEntities = ofLabel(['GPE', 'LOC']);

  const entries: ParsedEducation[] = [];
  for (const block of educationBlocks(lines)) {
    const dated = datesAndResidual(block);
    const values = dated.residual.map(cleanLine).filter(Boolean);
    if (values.length === 0) continue;
    const startDate = dated.startDate;
    let endDate = dated.endDate || blockYear(block);

    const blockText = values.join('\n');
    const degreeLine = values.find(mentionsDegree) ?? '';
    let degree = '';
    let field = '';
    let institution = '';
    let location = '';
    if (degreeLine) {
      const [left, right] = splitOnSeparator(degreeLine);
      const [splitDegree, splitField] = splitDegreeField(left);
      degree = bestDegreeEntity(degreeEntities, degreeLine, left) || splitDegree;
      field = bestFieldEntity(fieldEntities, degreeLine, left, splitField) || splitField;
      if (right) {
        const graduation = educationDate(right);
        if (graduation) {
          if (!endDate || graduation.length > endDate.length) endDate = graduation;
        } else {
          institution = institutionFromRight(right);
        }
      }
    }
    if (!institution) institution = firstContained(institutionEntities, blockText);
    if (!institution) {
      institution = values.find((value) => INSTITUTION.test(value) && value !== degreeLine) ?? '';
    }
    if (!institution) {
      for (const value of values) {
        const candidate = educationInstitutionCandidate(value, degreeLine);
        if (candidate) {
          institution = candidate;
          break;
        }
      }
    }
    if (institution) location = educationLocation(values, institution);
    if (!location) {
      location =
        values.find(
          (value) => value !== institution && value !== degreeLine && isLocation(value),
        ) ?? '';
    }
    if (!location) location = uniqueContained(locationEntities, blockText).join(', ');
    if (institution || degree || field) {
      entries.push({ institution, degree, field, location, startDate, endDate });
    }
  }

  const warnings: string[] = [];
  if (entries.length === 0 && lines.some((line) => line.trim() && mentionsDegree(line))) {
    warnings.push(
      'A degree was detected but the education section could not be structured into entries.',
    );
  }
  return { entries, warnings };
}
