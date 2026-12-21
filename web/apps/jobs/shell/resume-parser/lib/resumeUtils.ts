import { countOf, formatCount, formatDecimal } from '@linearbits/sdk/ui';
import type { ParseDiagnostics, ParserResult } from './types';

export const MAX_INPUT_CHARACTERS = 200_000;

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

export function formatDateRange(startDate: string, endDate: string, current = false): string {
  const start = startDate.trim();
  const end = current ? 'Present' : endDate.trim();
  if (start && end) return `${start} — ${end}`;
  return start || end;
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

/** The portable JSON "Copy data" puts on the clipboard. The hover notes stay out of it. */
export function portableResumeJson(result: ParserResult): string {
  const { glossary: _glossary, ...resume } = result.resume;
  return JSON.stringify({ resume, diagnostics: result.diagnostics }, null, 2);
}
