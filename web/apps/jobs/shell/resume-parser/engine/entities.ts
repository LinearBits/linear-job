import { escapeRegExp, splitLines } from './text';

export interface Entity {
  readonly text: string;
  readonly label: string;
}

export interface NlpAnnotations {
  readonly engineId: string;
  readonly tokens: number;
  readonly sentences: number;
  readonly entities: readonly Entity[];
  readonly metrics: Readonly<Record<string, number>>;
}

const DEGREE_PHRASES: readonly string[] = [
  'Associate of Arts',
  'Associate of Science',
  'Associate',
  'Bachelor of Science',
  'Bachelor of Arts',
  'Bachelor of Engineering',
  'Bachelor of Technology',
  'Bachelor of Business Administration',
  'Bachelor of Laws',
  'Bachelor',
  'Master of Science',
  'Master of Arts',
  'Master of Engineering',
  'Master of Business Administration',
  'Master of Laws',
  'Master',
  'Doctor of Philosophy',
  'Doctorate',
  'B.S.',
  'B.A.',
  'B.Sc.',
  'B.Sc',
  'BSc',
  'B.Eng.',
  'B.Tech.',
  'B.B.A.',
  'BBA',
  'M.S.',
  'M.A.',
  'M.Sc.',
  'M.Sc',
  'MSc',
  'M.Eng.',
  'M.B.A.',
  'MBA',
  'Ph.D.',
  'PhD',
  'LL.B.',
  'LL.M.',
  'Higher Diploma',
  'Postgraduate Diploma',
  'Diploma',
  'Nanodegree',
];

const FIELD_PHRASES: readonly string[] = [
  'Computer Science',
  'Computer Engineering',
  'Software Engineering',
  'Information Technology',
  'Information Systems',
  'Data Science',
  'Electrical Engineering',
  'Mechanical Engineering',
  'Civil Engineering',
  'Telecommunications',
  'Telecom Applications Development',
  'Business Administration',
  'Mathematics',
  'Statistics',
  'Physics',
  'Economics',
  'Finance',
  'Accounting',
  'Marketing',
  'Management',
];

const INSTITUTION_KEYWORDS = [
  'university',
  'college',
  'institute',
  'academy',
  'school',
  'conservatory',
  'polytechnic',
];

const WORD = "[\\p{L}\\p{N}_&.'-]";
// Horizontal whitespace only, so a match never bleeds across a line break.
const INSTITUTION_PATTERN = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?:\\p{L}${WORD}+[ \\t]+){0,4}(?:${INSTITUTION_KEYWORDS.join('|')})(?![\\p{L}\\p{N}_])` +
    `(?:[ \\t]+(?:of|for)[ \\t]+(?:\\p{L}${WORD}+[ \\t]*){1,4})?`,
  'giu',
);

interface Span {
  readonly start: number;
  readonly end: number;
  readonly entity: Entity;
}

const EDUCATION_PATTERNS: readonly {
  readonly label: 'DEGREE' | 'FIELD';
  readonly pattern: RegExp;
}[] = (
  [
    ['DEGREE', DEGREE_PHRASES],
    ['FIELD', FIELD_PHRASES],
  ] as const
).flatMap(([label, phrases]) =>
  [...phrases]
    .sort((a, b) => b.length - a.length)
    .map((phrase) => ({
      label,
      pattern: new RegExp(`(?<![\\p{L}\\p{N}_.])${escapeRegExp(phrase)}(?![\\p{L}\\p{N}_])`, 'giu'),
    })),
);

function inReadingOrder(spans: readonly Span[]): Entity[] {
  return [...spans].sort((a, b) => a.start - b.start).map(({ entity }) => entity);
}

/** DEGREE / FIELD / INSTITUTION spans from the shared education vocabulary, in reading order. */
export function scanEducationEntities(text: string): Entity[] {
  return inReadingOrder(educationSpans(text));
}

function educationSpans(text: string): Span[] {
  const taken: [number, number][] = [];
  const found: Span[] = [];
  const claim = (start: number, end: number) => {
    if (taken.some(([s, e]) => start < e && s < end)) return false;
    taken.push([start, end]);
    return true;
  };
  for (const { label, pattern } of EDUCATION_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (claim(start, end)) found.push({ start, end, entity: { text: match[0], label } });
    }
  }
  for (const match of text.matchAll(INSTITUTION_PATTERN)) {
    const span = match[0].trim();
    const start = match.index;
    const end = start + span.length;
    if (claim(start, end)) found.push({ start, end, entity: { text: span, label: 'INSTITUTION' } });
  }
  return found;
}

const ORG_SUFFIXES = ['corp', 'corporation', 'inc', 'labs', 'llc', 'ltd', 'technologies'];
const anyCase = (word: string) =>
  [...word].map((character) => `[${character}${character.toUpperCase()}]`).join('');
const ORG_PATTERN = new RegExp(
  `(?<![\\p{L}\\p{N}_])(?:\\p{Lu}[\\p{Ll}\\p{N}&'-]*[ \\t]+)+(?:${ORG_SUFFIXES.map(anyCase).join('|')})(?![\\p{L}\\p{N}_])`,
  'gu',
);

const PLACES = [
  'New York',
  'San Francisco',
  'Los Angeles',
  'Chicago',
  'Austin',
  'Seattle',
  'Boston',
  'London',
  'Toronto',
  'Berlin',
  'Paris',
  'Amsterdam',
  'Dubai',
  'Riyadh',
  'Cairo',
  'Singapore',
  'Sydney',
  'Bangalore',
];

const PLACE_PATTERNS: readonly { readonly place: string; readonly pattern: RegExp }[] = PLACES.map(
  (place) => ({
    place,
    pattern: new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(place)}(?![\\p{L}\\p{N}_])`, 'gu'),
  }),
);

const PERSON_PATTERN = /^\s*(\p{Lu}\p{Ll}+)[ \t]+(\p{Lu}\p{Ll}+)(?![\p{L}\p{N}_])/u;

function patternSpans(text: string): Span[] {
  const entities: Span[] = [];
  let offset = 0;
  for (const line of splitLines(text)) {
    const person = PERSON_PATTERN.exec(line);
    if (person) {
      const value = `${person[1]} ${person[2]}`;
      const start = offset + person.index + (person[0].length - person[0].trimStart().length);
      entities.push({ start, end: start + value.length, entity: { text: value, label: 'PERSON' } });
    }
    offset += line.length + 1;
  }
  for (const match of text.matchAll(ORG_PATTERN)) {
    if (!/[\n\r]/.test(match[0])) {
      const value = match[0].trim();
      entities.push({
        start: match.index,
        end: match.index + value.length,
        entity: { text: value, label: 'ORG' },
      });
    }
  }
  for (const { place, pattern } of PLACE_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      entities.push({
        start: match.index,
        end: match.index + place.length,
        entity: { text: place, label: 'GPE' },
      });
    }
  }
  return entities;
}

/**
 * Rule-based entities in place of a statistical NER model: a person at the
 * start of a line, organisations ending in a company suffix, and known places,
 * plus education spans that do not overlap them, in reading order.
 */
export function resumeEntities(text: string): Entity[] {
  const patterns = patternSpans(text);
  const education = educationSpans(text).filter(
    (span) => !patterns.some((other) => span.start < other.end && other.start < span.end),
  );
  return inReadingOrder([...patterns, ...education]);
}

export function tokenCount(text: string): number {
  return text.match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu)?.length ?? 0;
}

export function sentenceCount(text: string): number {
  return splitLines(text)
    .flatMap((line) => line.split(/(?<=[.!?])\s+/))
    .filter((sentence) => sentence.trim()).length;
}
