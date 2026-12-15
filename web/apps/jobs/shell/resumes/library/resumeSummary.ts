import type { Resume, ResumeSummary } from '../data/resumesApi';
import { PLACEHOLDER_SOURCE_FILENAME } from '../data/placeholderSource';

/**
 * Blank and copied résumés are minted from a stub upload (or none, on this
 * device), so there is no original file worth naming or downloading.
 */
export function isPlaceholderSource(summary: Pick<ResumeSummary, 'originalFilename'>): boolean {
  const name = summary.originalFilename.trim().toLowerCase();
  return name === '' || name === PLACEHOLDER_SOURCE_FILENAME || name === 'seed.txt';
}

/** Where a studio-built résumé came from, in place of the stub file name. */
export function placeholderSourceLabel(summary: Pick<ResumeSummary, 'title'>): string {
  const copyOf = /^(.+) \(my copy\)$/.exec(summary.title.trim())?.[1];
  return copyOf ? `Copy of ${copyOf}` : 'Created in Résumé Studio';
}

/**
 * The card's one-word status, in the learner's terms. Parser provenance
 * ("which engine read it") is an implementation detail; what matters is whether
 * the draft is ready, still being read, or wants a look.
 */
export function parseStatusLabel(summary: Pick<ResumeSummary, 'parseStatus' | 'parseMode'>) {
  if (summary.parseStatus === 'processing') return 'Reading file…';
  if (summary.parseStatus === 'needs_review') return 'Needs review';
  if (summary.parseStatus === 'failed') return 'Couldn’t read file';
  if (summary.parseMode === 'basic') return 'Basic draft';
  if (summary.parseMode === 'ai' || summary.parseMode === 'hybrid') return 'AI structured';
  return 'Ready';
}

/** Tone for the status chip: anything still asking for attention reads as a warning. */
export function parseStatusTone(
  summary: Pick<ResumeSummary, 'parseStatus'>,
): 'warn' | 'bad' | 'neutral' {
  if (summary.parseStatus === 'failed') return 'bad';
  if (summary.parseStatus === 'needs_review' || summary.parseStatus === 'processing') {
    return 'warn';
  }
  return 'neutral';
}

export function summaryOf(resume: Resume): ResumeSummary {
  return {
    id: resume.id,
    title: resume.title,
    originalFilename: resume.originalFilename,
    isPublic: resume.isPublic,
    fileSizeBytes: resume.fileSizeBytes,
    parseStatus: resume.parseStatus,
    parseMode: resume.parseMode,
    parseError: resume.parseError,
    parseConfidence: resume.parseDiagnostics?.diagnostics.confidence,
    mappingVersion: resume.mappingVersion,
    chunkCount: resume.chunkCount,
    semanticReady: resume.semanticReady,
    hasParseProposal: Boolean(resume.parseProposal),
    updatedAt: resume.updatedAt,
  };
}

const FILE_EXTENSION = /\.(pdf|docx?|txt|rtf|odt|md|pages|html?)$/i;

/**
 * A title minted from an upload ("Jane_Doe_Resume_AI.pdf") reads as a file
 * name and wraps mid-word; show it as words. Hand-typed titles pass through.
 */
export function displayResumeTitle(title: string): string {
  const raw = title.trim();
  if (!FILE_EXTENSION.test(raw) && !raw.includes('_')) return raw;
  const words = raw.replace(FILE_EXTENSION, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return words || raw;
}

/** Server reasons that describe our pipeline rather than the learner's file. */
export const INTERNAL_REASON = /python|parser|engine|spacy|nlp|reprocess|service|worker|pipeline/i;

/** An internal reason that means our reader was down, not that the file is bad. */
export const READER_DOWN_REASON =
  /unavailable|offline|paused|interrupted|timed? ?out|reprocess|try again later/i;

/** The learner-facing line for a failed read our side caused: retry, don't blame the file. */
export const READER_DOWN_COPY =
  'Our reader was unavailable when this file arrived — reprocess it from the editor.';

/**
 * One short line under a card's status, in the learner's terms. Reasons about
 * the file itself ("This PDF is password-protected.") pass through; anything
 * naming our parsing machinery collapses to what the learner should do next.
 */
export function learnerParseNote(
  summary: Pick<ResumeSummary, 'parseStatus' | 'parseError'>,
): string | null {
  const reason = summary.parseError?.trim();
  if (!reason) return null;
  if (!INTERNAL_REASON.test(reason)) return reason;
  if (summary.parseStatus === 'failed') {
    if (READER_DOWN_REASON.test(reason)) return READER_DOWN_COPY;
    return 'We couldn’t read this file — open it to fill in the fields.';
  }
  return 'Basic draft ready — open it to check the fields.';
}

export function resumeLabel(resume: Pick<ResumeSummary, 'title' | 'originalFilename'>): string {
  return (
    resume.title.trim() ||
    (!isPlaceholderSource(resume) ? resume.originalFilename.trim() : '') ||
    'Untitled résumé'
  );
}
