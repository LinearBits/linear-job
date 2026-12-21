/**
 * Presentation helpers for parse provenance.
 *
 * Division of labour: the parse-status chip answers "did it work"; these answer
 * "what's missing". Keeping both in one module stops the two vocabularies from
 * drifting apart across the library card, the editor, and Resume Lab.
 */
import type { ResumeMapping, ResumeParseDiagnostics } from './data/resumesApi';

export function confidencePercent(confidence: number): number {
  return Math.round(Math.max(0, Math.min(1, confidence)) * 100);
}

/** Human labels for the field names the engines report as missing. */
const FIELD_LABELS: Record<string, string> = {
  name: 'your name',
  email: 'an email address',
  phone: 'a phone number',
  location: 'a location',
  summary: 'a professional summary',
  skills: 'a skills section',
  experience: 'work experience',
  education: 'education',
  projects: 'projects',
};

/** Where in the editor a missing field can be corrected. */
const FIELD_PATHS: Record<string, string> = {
  name: 'contact.name',
  email: 'contact.email',
  phone: 'contact.phone',
  location: 'contact.location',
  summary: 'summary',
  skills: 'skills',
  experience: 'experience',
  education: 'education',
  projects: 'projects',
};

export interface ParseNotice {
  id: string;
  kind: 'missing' | 'warning';
  text: string;
  /** Dotted path into the mapping, when the notice points at a fixable field. */
  fieldPath?: string | undefined;
  /** True once the résumé actually has this field, so it can be dimmed. */
  resolved: boolean;
}

const MAX_UNPLACED = 8;

function folded(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function hasField(mapping: ResumeMapping | undefined, field: string): boolean {
  if (!mapping) return false;
  const hasText = (value: string | undefined) => Boolean(value?.trim());
  switch (field) {
    case 'name':
      return hasText(mapping.contact?.name);
    case 'email':
      return hasText(mapping.contact?.email);
    case 'phone':
      return hasText(mapping.contact?.phone);
    case 'location':
      return hasText(mapping.contact?.location);
    case 'summary':
      return hasText(mapping.summary);
    case 'skills':
      return (mapping.skills ?? []).some(
        (skill) =>
          hasText(skill.name) ||
          hasText(skill.category) ||
          (skill.tags ?? []).some((tag) => hasText(tag)),
      );
    case 'experience':
      return (mapping.experience ?? []).some(
        (entry) =>
          hasText(entry.role) ||
          hasText(entry.company) ||
          hasText(entry.start) ||
          hasText(entry.end) ||
          (entry.bullets ?? []).some(
            (bullet) => hasText(bullet.text) || (bullet.tags ?? []).some((tag) => hasText(tag)),
          ),
      );
    case 'education':
      return (mapping.education ?? []).some(
        (entry) =>
          hasText(entry.school) ||
          hasText(entry.degree) ||
          hasText(entry.start) ||
          hasText(entry.end) ||
          hasText(entry.details),
      );
    case 'projects':
      return (mapping.projects ?? []).some(
        (project) =>
          hasText(project.name) ||
          (project.tags ?? []).some((tag) => hasText(tag)) ||
          (project.bullets ?? []).some(
            (bullet) => hasText(bullet.text) || (bullet.tags ?? []).some((tag) => hasText(tag)),
          ),
      );
    default:
      return false;
  }
}

/**
 * Turns raw diagnostics into reviewable items, marking each individually
 * resolved against the *current* mapping. Notices are recorded at parse time, so
 * a user who has since filled a field should see that reflected rather than
 * being nagged about something they already fixed.
 */
export function parseNotices(
  diagnostics: ResumeParseDiagnostics | undefined,
  mapping: ResumeMapping | undefined,
): ParseNotice[] {
  if (!diagnostics) return [];
  const notices: ParseNotice[] = [];

  for (const field of diagnostics.diagnostics.missingFields ?? []) {
    notices.push({
      id: `missing:${field}`,
      kind: 'missing',
      text: `Couldn't find ${FIELD_LABELS[field] ?? field}`,
      fieldPath: FIELD_PATHS[field],
      resolved: hasField(mapping, field),
    });
  }
  for (const [index, warning] of (diagnostics.diagnostics.warnings ?? []).entries()) {
    notices.push({
      id: `warning:${index}`,
      kind: 'warning',
      text: warning,
      // Warnings describe the parse itself, so they cannot be auto-resolved.
      resolved: false,
    });
  }
  const unplaced = (diagnostics.diagnostics.unplaced ?? []).slice(0, MAX_UNPLACED);
  if (unplaced.length > 0) {
    const written = folded(JSON.stringify(mapping ?? {}));
    for (const line of unplaced) {
      notices.push({
        id: `unplaced:${line}`,
        kind: 'warning',
        text: `Not in any section: “${line}”`,
        resolved: written.includes(folded(line)),
      });
    }
  }
  return notices;
}

export function unresolvedNoticeCount(notices: readonly ParseNotice[]): number {
  return notices.filter((notice) => !notice.resolved).length;
}

/** One-line verdict for the intake tail, e.g. "7 sections found · 82% confidence". */
export function parseVerdictLine(diagnostics: ResumeParseDiagnostics | undefined): string {
  if (!diagnostics) return '';
  const parts: string[] = [];
  const pages = diagnostics.extraction?.metrics?.pageCount;
  if (typeof pages === 'number' && pages > 0) {
    parts.push(`Read ${pages} page${pages === 1 ? '' : 's'}`);
  }
  const sections = diagnostics.diagnostics.recognizedSections?.length ?? 0;
  if (sections > 0) parts.push(`${sections} section${sections === 1 ? '' : 's'} found`);
  parts.push(`${confidencePercent(diagnostics.diagnostics.confidence)}% confidence`);
  return parts.join(' · ');
}
