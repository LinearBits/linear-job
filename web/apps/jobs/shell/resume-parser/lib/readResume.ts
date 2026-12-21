import { countOf } from '@linearbits/sdk/ui';
import type { ResumeMapping } from '@/platform/api/resumesApi';
import {
  extractionErrorCopy,
  showProviderSettings,
} from '@jobs/shell/resumes/data/resumeIntakeErrors';
import { previewResumeFile } from '@jobs/shell/resumes/data/resumesApi';
import { parseJsonResumeImport } from '@jobs/shell/resumes/export/resumePortableImport';
import { fromJobsResumeMapping } from './jobsResumeBridge';
import type { ParsedResume, ParserDescriptor, ParserResult } from './types';

const AI_READER: ParserDescriptor = {
  id: 'ai',
  name: 'Read with AI',
  version: '1',
  kind: 'llm',
  description: 'Read by your connected AI provider.',
  capabilities: [],
};

/** Data that was structured already: a saved résumé, a JSON Resume file, the sample. */
const STRUCTURED: ParserDescriptor = {
  id: 'structured',
  name: 'Loaded as saved',
  version: '1',
  kind: 'data',
  description: 'Loaded as it was saved, without an AI call.',
  capabilities: [],
};

const MAX_UNPLACED_NOTICES = 6;

export class ResumeReadError extends Error {
  constructor(
    message: string,
    readonly canRetry: boolean,
    /** Connecting or fixing an AI provider is what gets past this. */
    readonly needsProvider: boolean,
  ) {
    super(message);
    this.name = 'ResumeReadError';
  }
}

function recognizedSections(resume: ParsedResume): string[] {
  const sections: [string, boolean][] = [
    ['summary', resume.summary !== ''],
    ['skills', resume.skills.length > 0],
    ['experience', resume.experience.length > 0],
    ['education', resume.education.length > 0],
    ['projects', resume.projects.length > 0],
    ['certifications', resume.certifications.length > 0],
    ['awards', (resume.awards ?? []).length > 0],
    ['publications', (resume.publications ?? []).length > 0],
    ['languages', resume.languages.length > 0],
  ];
  return sections.filter(([, found]) => found).map(([name]) => name);
}

function missingFields(resume: ParsedResume): string[] {
  const fields: [string, boolean][] = [
    ['name', resume.name === ''],
    ['email', resume.email === ''],
    ['experience', resume.experience.length === 0],
  ];
  return fields.filter(([, missing]) => missing).map(([name]) => name);
}

function unplacedNotices(lines: readonly string[]): string[] {
  const shown = lines.slice(0, MAX_UNPLACED_NOTICES).map((line) => `Not placed: “${line}”`);
  const rest = lines.length - shown.length;
  return rest > 0 ? [...shown, `${countOf(rest, 'more line')} not placed`] : shown;
}

function toReading(
  parser: ParserDescriptor,
  mapping: ResumeMapping,
  unplaced: readonly string[] = [],
  durationMs = 0,
): ParserResult {
  const resume = fromJobsResumeMapping(mapping);
  return {
    parser,
    resume,
    durationMs,
    diagnostics: {
      recognizedSections: recognizedSections(resume),
      missingFields: missingFields(resume),
      warnings: unplacedNotices(unplaced),
      metrics: {},
    },
  };
}

export function libraryReading(mapping: ResumeMapping): ParserResult {
  return toReading(STRUCTURED, mapping);
}

/** Pasted text goes through the same reader as a file. */
export function pastedResumeFile(text: string): File {
  return new File([text], 'Pasted résumé.txt', { type: 'text/plain' });
}

/** One AI call per file; a JSON Resume file is data already and makes none. */
export async function readResumeFile(file: File, signal: AbortSignal): Promise<ParserResult> {
  if (file.name.toLowerCase().endsWith('.json')) {
    const imported = parseJsonResumeImport(await file.text());
    if (!imported) {
      throw new ResumeReadError(
        'No JSON Resume fields found. Export the file again, or choose the PDF or Word version.',
        false,
        false,
      );
    }
    return libraryReading(imported.mapping);
  }
  const started = performance.now();
  const res = await previewResumeFile(file, undefined, signal);
  if (!res.ok) {
    const copy = extractionErrorCopy(res.code, res.error);
    throw new ResumeReadError(
      `${copy.title}. ${copy.message}`,
      copy.canRetry,
      showProviderSettings(res.code),
    );
  }
  return toReading(
    AI_READER,
    res.data.mapping,
    res.data.unplaced ?? [],
    Math.round(performance.now() - started),
  );
}
