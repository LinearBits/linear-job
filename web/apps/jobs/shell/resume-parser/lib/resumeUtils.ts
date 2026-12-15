import { countOf, formatCount, formatDecimal } from '@linearbits/sdk/ui';
import type { ParseDiagnostics, ParserResult } from './types';

export const MAX_INPUT_CHARACTERS = 200_000;

export const SAMPLE_RESUME = `MAYA CHEN
Senior Product Engineer
Austin, TX · maya.chen@example.com · (512) 555-0148
https://linkedin.com/in/mayachen · https://mayachen.dev

SUMMARY
Product-minded engineer with 8 years of experience building accessible, data-intensive web applications. Led platform initiatives that improved release confidence and made complex workflows easier to understand.

SKILLS
TypeScript, React, Node.js, Go, PostgreSQL, GraphQL, AWS, Docker, Figma, Design Systems, Accessibility, Technical Leadership

EXPERIENCE
Senior Product Engineer | Northstar Labs | Austin, TX
March 2021 – Present
- Led a cross-functional team of 6 to rebuild the analytics workspace in React and TypeScript, cutting task completion time by 34%.
- Designed a typed component platform adopted by 5 product teams and reduced duplicated UI code by 41%.
- Introduced contract testing and deployment previews, improving successful weekly releases from 88% to 98%.

Software Engineer | Orbit Commerce | Remote
June 2017 – February 2021
- Built Node.js and PostgreSQL services processing 2.4M inventory updates per day.
- Partnered with design to ship an accessible merchant dashboard used by 12,000 businesses.
- Mentored 4 engineers and facilitated architecture reviews across the checkout group.

EDUCATION
University of Texas at Austin
B.S. in Computer Science, 2017

PROJECTS
OpenTelemetry Explorer | React, Go, ClickHouse
Interactive trace explorer for debugging distributed systems. https://github.com/mayachen/otel-explorer

CERTIFICATIONS
AWS Certified Solutions Architect – Associate

LANGUAGES
English (Native), Mandarin (Professional)`;

export function countWords(text: string): number {
  const normalized = text.trim();
  return normalized ? normalized.split(/\s+/).length : 0;
}

export function validateResumeText(text: string): string | null {
  if ([...text].length > MAX_INPUT_CHARACTERS) {
    return `Résumé text must contain at most ${countOf(MAX_INPUT_CHARACTERS, 'character')}.`;
  }
  return null;
}

export function formatDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) return '—';
  if (durationMs < 1000) return `${formatCount(durationMs)} ms`;
  return `${formatDecimal(durationMs / 1000, durationMs < 10_000 ? 2 : 1)} s`;
}

export function formatMetricLabel(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^./, (character) => character.toUpperCase());
}

export function formatDateRange(startDate: string, endDate: string, current = false): string {
  const start = startDate.trim();
  const end = current ? 'Present' : endDate.trim();
  if (start && end) return `${start} — ${end}`;
  return start || end;
}

/** A 0–100 whole percentage from a confidence given as 0–1 or 0–100. */
export function confidencePercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const normalized = value <= 1 ? value * 100 : value;
  return Math.max(0, Math.min(100, Math.round(normalized)));
}

/** What the reviewer should check: missing fields first, then warnings, each once. */
export function reviewNotices(
  diagnostics: Pick<ParseDiagnostics, 'missingFields' | 'warnings'>,
): string[] {
  return Array.from(
    new Set([
      ...diagnostics.missingFields.map((field) => `Missing or unclear: ${field}`),
      ...diagnostics.warnings,
    ]),
  ).filter(Boolean);
}

/** The portable JSON "Copy data" puts on the clipboard: the parser, the résumé, and its diagnostics. */
export function portableResumeJson(result: ParserResult): string {
  return JSON.stringify(
    { parser: result.parser, resume: result.resume, diagnostics: result.diagnostics },
    null,
    2,
  );
}
