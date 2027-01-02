import type { Application, JobSummary } from '@jobs/shell/jobs/data/jobsApi';
import type { StarterPickerItem } from '../StarterPicker';
import { coverStarters } from '../starterTemplates';
import { formatShortDate } from '@jobs/lib/format';
import { COVER_LETTER_TONES, type CoverLetter } from '@jobs/shell/hub/auto-apply/autoApplyApi';
import { formatResumeAiError, isUpgradeError } from '@jobs/shell/resumes/formatResumeAiError';
import { JOBS_PATHS } from '@jobs/jobsPaths';
import { triggerDownload } from '@jobs/shell/hub/resume-lab/applicantKitExport';

export type LetterJob = Pick<JobSummary, 'id' | 'title' | 'companyName'> & { manual?: true };

export function trackedLetterJobs(
  applications: readonly Application[],
  previous: readonly LetterJob[] = [],
): LetterJob[] {
  const jobs = new Map(previous.map((job) => [job.id, job]));
  for (const app of applications) {
    if (app.job?.id) {
      if (!jobs.has(app.job.id)) jobs.set(app.job.id, app.job);
      continue;
    }
    const title = app.jobTitle?.trim();
    const companyName = app.jobCompany?.trim();
    if (!app.id || !title || !companyName) continue;
    // This key selects a draft target only. The API accepts posting IDs, never application IDs.
    const id = 'application:' + app.id;
    jobs.set(id, { id, title, companyName, manual: true });
  }
  return [...jobs.values()];
}

export const LETTER_PAGE_SIZE = 12;
export const JOB_SEARCH_PAGE_SIZE = 100;
export const COVER_AI_ACCESS_ERROR =
  'Connect your LLM provider (Claude, ChatGPT, Gemini, Ollama, or any OpenAI-compatible endpoint) to generate letters.';
/** AI keys live in Jobs settings — AI Apply is a Pro page and would dead-end a free account. */
export const AI_KEYS_PATH = `${JOBS_PATHS.settings}#ai-keys`;

export function toneLabel(tone: string): string {
  return COVER_LETTER_TONES.find((t) => t.value === tone)?.label ?? tone;
}

export function formatCoverLetterAiError(error: string): string {
  return isUpgradeError(error) ? COVER_AI_ACCESS_ERROR : formatResumeAiError(error);
}

export const COVER_STARTER_ITEMS: StarterPickerItem[] = coverStarters.map((starter) => ({
  id: starter.id,
  category: starter.category,
  title: starter.title,
  subtitle: starter.description,
  preview: starter.body,
}));

export const QUICK_REFINE_PROMPTS = [
  { label: 'Shorter (~180w)', instruction: 'Trim to around 180 words without losing specifics' },
  { label: 'Impact-led', instruction: 'Lead with measurable achievements and concrete impact' },
  {
    label: 'Warmer opening',
    instruction: 'Make the opening paragraph warmer and more conversational',
  },
] as const;

export function copyLetterText(text: string, onDone: (ok: boolean) => void) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(text).then(
      () => onDone(true),
      () => onDone(false),
    );
  } else {
    onDone(false);
  }
}

/** A file name from a letter title, keeping letters in any script ("Café — Ingénieure"). */
export function letterFileName(title: string): string {
  const slug = title
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return `${slug || 'cover-letter'}.txt`;
}

export function downloadLetterTxt(title: string, body: string, onFail: () => void) {
  try {
    triggerDownload(new Blob([body], { type: 'text/plain;charset=utf-8' }), letterFileName(title));
  } catch {
    onFail();
  }
}

export function downloadLetterMd(title: string, body: string, onFail: () => void) {
  try {
    const md = `# ${title.trim() || 'Cover Letter'}\n\n${body.trim()}\n`;
    triggerDownload(
      new Blob([md], { type: 'text/markdown;charset=utf-8' }),
      letterFileName(title).replace(/\.txt$/, '.md'),
    );
  } catch {
    onFail();
  }
}

const COVER_CLICHE_PATTERNS: { label: string; regex: RegExp }[] = [
  { label: '“To whom it may concern”', regex: /to whom it may concern/i },
  { label: '“I am writing to apply”', regex: /i am writing to (apply|express my interest)/i },
  { label: '“Think outside the box”', regex: /think outside the box/i },
  { label: '“Hard worker / team player”', regex: /\b(hard worker|passionate team player)\b/i },
  { label: '“Synergy / go-getter”', regex: /\b(synergy|go-getter)\b/i },
];

export function scanCoverLetterCliches(text: string): string[] {
  return COVER_CLICHE_PATTERNS.filter((item) => item.regex.test(text)).map((item) => item.label);
}

/** The job a letter was written for, e.g. "Acme — Backend Engineer". */
export function letterJob(letter: Pick<CoverLetter, 'jobCompany' | 'jobTitle'>): string {
  return [letter.jobCompany?.trim(), letter.jobTitle?.trim()].filter(Boolean).join(' — ');
}

/** A saved title, else the job it targets — never "undefined — undefined". */
export function letterTitle(letter: CoverLetter): string {
  return letter.title?.trim() || letterJob(letter) || 'Untitled letter';
}

/** Tone · job (when the title doesn't already say it) · AI · date, without empty parts. */
export function letterMeta(letter: CoverLetter): string {
  const job = letterJob(letter);
  return [
    toneLabel(letter.tone),
    job && job !== letterTitle(letter) ? job : '',
    letter.source === 'ai' ? 'AI draft' : '',
    formatShortDate(letter.updatedAt, { empty: '', invalid: '' }),
  ]
    .filter(Boolean)
    .join(' · ');
}
