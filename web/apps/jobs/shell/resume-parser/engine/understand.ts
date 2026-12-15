import type { ParseDiagnostics, ParsedProject, ParsedResume } from '../lib/types';
import type { Entity, NlpAnnotations } from './entities';
import { extractPhone, PHONE_CANDIDATE, PHONE_CANDIDATE_GLOBAL } from './phone';
import {
  casefold,
  codePointLength,
  normalizePhrase,
  splitLines,
  splitOnce,
  stripChars,
  truncate,
  unique,
} from './text';
import {
  cleanLine,
  DATE_RANGE,
  isBullet,
  isLocation,
  nonEmpty,
  ROLE_WORDS,
  withoutLocationPrefix,
} from './patterns';
import { PROJECT_SKILL_PREFIXES, splitSections, type DocumentSections } from './sections';
import { inferSkills, parseSkills } from './skills';
import { parseExperience } from './experience';
import { parseEducation } from './education';

export interface UnderstoodResume {
  readonly resume: ParsedResume;
  readonly diagnostics: ParseDiagnostics;
}

export class EmptyResumeError extends Error {
  constructor() {
    super('Resume text cannot be empty.');
    this.name = 'EmptyResumeError';
  }
}

const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const EMAIL_ALL = new RegExp(EMAIL.source, 'gi');
const URL_ALL = /(?:https?:\/\/|www\.)[^\s<>"']+|(?:linkedin|github)\.com\/[^\s<>"']+/gi;
const URL_TEST = new RegExp(URL_ALL.source, 'i');

function cleanUrl(value: string): string {
  return stripChars(value.trim(), '.,;)', 'right');
}

export function understandResume(text: string, annotations: NlpAnnotations): UnderstoodResume {
  const normalizedText = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalizedText) throw new EmptyResumeError();

  const document = splitSections(normalizedText);
  const contact = parseContact(document, annotations);
  let summary = parseSummary(document.sections.summary);
  const sectionSkills = parseSkills(document.sections.skills);
  const inferredSkills = inferSkills(normalizedText);
  const skills = unique([...sectionSkills, ...inferredSkills]).slice(0, 80);
  const warnings: string[] = [];
  if (sectionSkills.length === 0 && inferredSkills.length > 0) {
    warnings.push('No skills section was found; skills were inferred from normalized matches.');
  }
  if (!summary) {
    summary = fallbackSummary(document.header, [contact.name, contact.headline, contact.location]);
    if (summary) warnings.push('No summary section was found; a header paragraph was used.');
  }

  const experience = parseExperience(document.sections.experience, annotations);
  const education = parseEducation(document.sections.education, annotations);
  warnings.push(...education.warnings);

  const resume: ParsedResume = {
    ...contact,
    summary,
    skills,
    experience,
    education: education.entries,
    projects: parseProjects(document.sections.projects),
    awards: parseLineRecords(document.sections.awards),
    publications: parseLineRecords(document.sections.publications),
    certifications: parseSimpleList(document.sections.certifications),
    languages: parseSimpleList(document.sections.languages),
  };
  return {
    resume,
    diagnostics: diagnostics(normalizedText, resume, document, annotations, warnings),
  };
}

function contactZone(lines: readonly string[]): string[] {
  const zone: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (zone.length > 0 && (isBullet(raw) || DATE_RANGE.test(line))) break;
    zone.push(line);
    if (zone.length === 10) break;
  }
  return zone;
}

function entityInZone(
  entities: readonly Entity[],
  zone: string,
  labels: ReadonlySet<string>,
): string {
  const folded = casefold(zone);
  for (const entity of entities) {
    const value = entity.text.trim();
    if (/[\n\r]/.test(value)) continue;
    if (labels.has(entity.label) && folded.includes(casefold(value))) return value;
  }
  return '';
}

function looksLikeName(line: string): boolean {
  if (!line || codePointLength(line) > 70 || /[|@/:0-9\n\r]/.test(line) || ROLE_WORDS.test(line)) {
    return false;
  }
  const words = line.replace(/\./g, '').split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 5) return false;
  return words.every((word) => {
    const first = [...word][0] ?? '';
    return first !== first.toLowerCase();
  });
}

function looksLikeContactLabel(line: string): boolean {
  return /^(?:email|phone|mobile|website|linkedin|github|location)\s*:?$/i.test(line);
}

function parseContact(
  document: DocumentSections,
  annotations: NlpAnnotations,
): Pick<ParsedResume, 'name' | 'headline' | 'email' | 'phone' | 'location' | 'links'> {
  const contactLines = [...contactZone(document.header), ...contactZone(document.sections.contact)];
  const contactText = contactLines.join('\n');
  const email = EMAIL.exec(contactText)?.[0] ?? '';
  const phone = extractPhone(contactText);
  const links = unique([...contactText.matchAll(URL_ALL)].map((match) => cleanUrl(match[0])));

  const residual: string[] = [];
  for (const raw of contactLines) {
    const line = raw
      .replace(EMAIL_ALL, '')
      .replace(URL_ALL, '')
      .replace(PHONE_CANDIDATE_GLOBAL, '');
    for (const part of line.split(/\s+(?:\||•|·|—|–)\s+|;/u)) {
      const cleaned = cleanLine(part);
      if (cleaned) residual.push(cleaned);
    }
  }

  let location = '';
  const locationLine = residual.find(isLocation);
  if (locationLine) location = withoutLocationPrefix(locationLine);
  if (!location) {
    location = entityInZone(annotations.entities, contactText, new Set(['GPE', 'LOC', 'FAC']));
  }

  let name = residual.find(looksLikeName) ?? '';
  if (!name) {
    const entityName = entityInZone(annotations.entities, contactText, new Set(['PERSON']));
    if (looksLikeName(entityName)) name = entityName;
  }

  const consumed = new Set([casefold(name), casefold(location)]);
  const headline =
    residual.find(
      (line) =>
        !consumed.has(casefold(line)) &&
        !looksLikeContactLabel(line) &&
        codePointLength(line) <= 120,
    ) ?? '';
  return { name, headline, email, phone, location, links };
}

function parseSummary(lines: readonly string[]): string {
  return truncate(nonEmpty(lines).join(' '), 1600);
}

function fallbackSummary(lines: readonly string[], excluded: readonly string[]): string {
  const folded = new Set(excluded.filter(Boolean).map(casefold));
  for (const line of nonEmpty(lines)) {
    if (
      !folded.has(casefold(line)) &&
      codePointLength(line) >= 45 &&
      !EMAIL.test(line) &&
      !PHONE_CANDIDATE.test(line) &&
      !URL_TEST.test(line)
    ) {
      return truncate(line, 1600);
    }
  }
  return '';
}

function projectBlocks(lines: readonly string[]): string[][] {
  const blocks: string[][] = [];
  let current: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (current.length > 0) {
        blocks.push(current);
        current = [];
      }
      continue;
    }
    const followsHighlights = current.slice(1).some(isBullet);
    const looksLikeNewTitle =
      !isBullet(raw) && !/[.:;]$/.test(line) && line.split(/\s+/).length <= 12;
    if (current.length > 0 && followsHighlights && looksLikeNewTitle) {
      blocks.push(current);
      current = [];
    }
    current.push(raw);
  }
  if (current.length > 0) blocks.push(current);
  return blocks;
}

function parseProjects(lines: readonly string[]): ParsedProject[] {
  const projects: ParsedProject[] = [];
  for (const block of projectBlocks(lines)) {
    const values = block.map(cleanLine).filter(Boolean);
    if (values.length === 0) continue;
    const blockText = block.join('\n');
    const links = [...blockText.matchAll(URL_ALL)].map((match) => cleanUrl(match[0]));
    const name = stripChars((values[0] ?? '').replace(URL_ALL, '').trim(), ' |-');
    const descriptionValues: string[] = [];
    for (const value of values.slice(1)) {
      const parts = splitOnce(value, ':');
      if (parts && PROJECT_SKILL_PREFIXES.has(normalizePhrase(parts[0]))) continue;
      descriptionValues.push(stripChars(value.replace(URL_ALL, '').trim(), ' |-'));
    }
    const description = truncate(descriptionValues.filter(Boolean).join(' '), 1200);
    if (name || description) {
      projects.push({
        name,
        description,
        technologies: inferSkills(blockText),
        link: links[0] ?? '',
      });
    }
  }
  return projects;
}

function parseSimpleList(lines: readonly string[]): string[] {
  const values = nonEmpty(lines).flatMap((line) => line.split(/[,;|•·]/u).map(cleanLine));
  return unique(values.filter(Boolean)).slice(0, 80);
}

function parseLineRecords(lines: readonly string[]): string[] {
  return unique(nonEmpty(lines)).slice(0, 80);
}

const CONFIDENCE_WEIGHTS: readonly [keyof ParsedResume, number][] = [
  ['name', 0.12],
  ['email', 0.1],
  ['phone', 0.04],
  ['location', 0.04],
  ['summary', 0.12],
  ['skills', 0.14],
  ['experience', 0.22],
  ['education', 0.1],
  ['projects', 0.04],
];

function present(value: unknown): boolean {
  return Array.isArray(value) ? value.length > 0 : Boolean(value);
}

function diagnostics(
  text: string,
  resume: ParsedResume,
  document: DocumentSections,
  annotations: NlpAnnotations,
  initialWarnings: readonly string[],
): ParseDiagnostics {
  const missingFields = (
    ['name', 'email', 'summary', 'skills', 'experience', 'education'] as const
  ).filter((field) => !present(resume[field]));
  const warnings = [...initialWarnings];
  if (document.recognized.length === 0) warnings.push('No recognized section headings were found.');
  if (document.unmatchedLines > 0) {
    warnings.push(`${document.unmatchedLines} non-empty lines were outside recognized sections.`);
  }
  let confidence = CONFIDENCE_WEIGHTS.reduce(
    (sum, [field, weight]) => (present(resume[field]) ? sum + weight : sum),
    0,
  );
  confidence += Math.min(0.08, document.recognized.length * 0.01);
  return {
    confidence: Math.round(Math.min(1, confidence) * 100) / 100,
    recognizedSections: [...document.recognized],
    missingFields: [...missingFields],
    warnings: unique(warnings),
    metrics: {
      inputCharacters: codePointLength(text),
      inputLines: splitLines(text).length,
      recognizedSectionCount: document.recognized.length,
      unmatchedLines: document.unmatchedLines,
      skillCount: resume.skills.length,
      experienceCount: resume.experience.length,
      educationCount: resume.education.length,
      projectCount: resume.projects.length,
      awardCount: resume.awards?.length ?? 0,
      publicationCount: resume.publications?.length ?? 0,
      certificationCount: resume.certifications.length,
      languageCount: resume.languages.length,
      tokenCount: annotations.tokens,
      sentenceCount: annotations.sentences,
      entityCount: annotations.entities.length,
      ...annotations.metrics,
    },
  };
}
