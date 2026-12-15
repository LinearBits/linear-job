import { formatMoney } from '@jobs/lib/format';
import {
  EmployerApiError,
  type EmployerJob,
  type EmployerJobInput,
  type ScreeningQuestion,
} from '@jobs/platform/api/employerApi';
import { STORAGE_KEYS } from '@jobs/store/storageKeys';
import { readSessionDraftParsed } from '@jobs/lib/persistence/sessionDraft';
import { HIRING_ROLE_CATEGORIES } from './roleCategories';

export const EMPTY_JOB: EmployerJobInput = {
  title: '',
  department: HIRING_ROLE_CATEGORIES[0].label,
  location: '',
  workMode: 'remote',
  employmentType: 'full_time',
  seniority: '',
  industry: '',
  companySize: '',
  salaryMin: null,
  salaryMax: null,
  salaryCurrency: 'USD',
  sponsorship: false,
  skills: [],
  benefits: [],
  description: '',
  screeningQuestions: [],
  applicationRoute: 'internal',
  applicationEmail: '',
  applicationUrl: '',
};

export function editableJob(job: EmployerJob): EmployerJobInput {
  return {
    title: job.title,
    department: job.department ?? '',
    location: job.location ?? '',
    workMode: job.workMode,
    employmentType: job.employmentType,
    seniority: job.seniority ?? '',
    industry: job.industry ?? '',
    companySize: job.companySize ?? '',
    salaryMin: job.salaryMin ?? null,
    salaryMax: job.salaryMax ?? null,
    salaryCurrency: job.salaryCurrency ?? 'USD',
    sponsorship: job.sponsorship,
    skills: job.skills ?? [],
    benefits: job.benefits ?? [],
    description: job.description,
    screeningQuestions: job.screeningQuestions ?? [],
    applicationRoute: job.applicationRoute,
    applicationEmail: job.applicationEmail ?? '',
    applicationUrl: job.applicationUrl ?? '',
  };
}

/** Mutation responses omit the list-only applicant count; keep the one we had. */
export function withApplicantCount(next: EmployerJob, previous: EmployerJob): EmployerJob {
  const applicantCount = next.applicantCount ?? previous.applicantCount;
  return applicantCount === undefined ? next : { ...next, applicantCount };
}

export const JOBS_PAGE_SIZE = 25;

/** What the unsaved-changes choice says for each way out of the editor. */
export const UNSAVED_PROMPTS = {
  leave: {
    message: 'This live role has unsaved changes. Candidates see them only after you save.',
    save: 'Save and leave',
    discard: 'Discard changes',
  },
  pause: {
    message: 'Pause this role? You also have unsaved changes.',
    save: 'Save and pause',
    discard: 'Discard and pause',
  },
  close: {
    message: 'Close this role? Existing applications are kept. You also have unsaved changes.',
    save: 'Save and close',
    discard: 'Discard and close',
  },
} as const;

export const WORK_MODE_LABELS: Record<EmployerJobInput['workMode'], string> = {
  remote: 'Remote',
  hybrid: 'Hybrid',
  onsite: 'On-site',
};

export const EMPLOYMENT_TYPE_LABELS: Record<EmployerJobInput['employmentType'], string> = {
  full_time: 'Full time',
  part_time: 'Part time',
  contract: 'Contract',
  temporary: 'Temporary',
  internship: 'Internship',
};

export function previewPay(editor: EmployerJobInput): string {
  const currency = editor.salaryCurrency || 'USD';
  const { salaryMin: min, salaryMax: max } = editor;
  const range =
    min != null && max != null
      ? `${formatMoney(min, currency)} – ${formatMoney(max, currency)}`
      : min != null
        ? `From ${formatMoney(min, currency)}`
        : `Up to ${formatMoney(max ?? 0, currency)}`;
  return `${range} / year`;
}

/** The server refuses (422) a posting whose title is not a tech role. */
/** `openJobId` value that opens a new draft instead of an existing role. */
export const NEW_ROLE = 'new';

export function descriptionWords(description: string): number {
  const text = description.trim();
  return text ? text.split(/\s+/).length : 0;
}

export function isNonTechRoleError(error: unknown): error is EmployerApiError {
  return error instanceof EmployerApiError && error.status === 422;
}

/** A typed application destination that cannot work, or undefined while it is empty or fine. */
export function applicationEmailError(value: string | null | undefined): string | undefined {
  const email = value?.trim() ?? '';
  return email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ? 'Enter an email like jobs@company.com.'
    : undefined;
}

export function applicationUrlError(value: string | null | undefined): string | undefined {
  const raw = value?.trim() ?? '';
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? undefined
      : 'Use a link that starts with https://.';
  } catch {
    return 'Enter the full link, including https://.';
  }
}

export function parseSalaryInput(value: string): number | null {
  if (!value) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  // Whole units only: the server stores integers.
  return Math.round(parsed);
}

/** The largest salary the server stores (a 32-bit integer column). */
export const MAX_SALARY = 2_147_483_647;

/** Character limits the server enforces, mirrored so the editor stops at them. */
export const JOB_FIELD_LIMITS = {
  title: 200,
  location: 240,
  seniority: 120,
  industry: 160,
  companySize: 80,
  description: 50_000,
  applicationEmail: 254,
  applicationUrl: 2048,
} as const;

/**
 * Why the salary range cannot be saved, or ''. A blocking problem stops
 * autosave so the server never sees (and refuses) the same bad range again.
 */
export function salaryProblem(
  min: number | null | undefined,
  max: number | null | undefined,
): string {
  for (const value of [min, max]) {
    if (typeof value !== 'number') continue;
    if (value <= 0) return 'Salary must be more than zero. Leave it empty to hide pay.';
    if (value > MAX_SALARY) return 'That salary is too large. Enter the yearly amount.';
  }
  return '';
}

/** The first problem that stops this draft from saving, or ''. */
export function jobEditorProblem(editor: EmployerJobInput): string {
  const salary = salaryProblem(editor.salaryMin, editor.salaryMax);
  if (salary) return salary;
  if (
    typeof editor.salaryMin === 'number' &&
    typeof editor.salaryMax === 'number' &&
    editor.salaryMin > editor.salaryMax
  ) {
    return 'The minimum salary is higher than the maximum. Swap them to save.';
  }
  return '';
}

/** A range that saves but probably has a typo, or ''. */
export function salaryWarning(
  min: number | null | undefined,
  max: number | null | undefined,
): string {
  if (typeof min !== 'number' || typeof max !== 'number' || min <= 0 || max <= min) return '';
  return max > min * 10
    ? 'The maximum is more than ten times the minimum. Check for a missing or extra zero.'
    : '';
}

export function splitTokens(value: string): string[] {
  return Array.from(
    new Set(
      value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

export function screeningQuestions(
  value: string,
  current: ScreeningQuestion[],
): ScreeningQuestion[] {
  const questions = value
    .split('\n')
    .map((question) => question.trim())
    .filter(Boolean);
  const normalizedCurrent = (item: ScreeningQuestion) =>
    (item.prompt ?? item.question).trim().toLocaleLowerCase();
  // Both namespaces are tracked separately: `questionIndex` walks the typed lines,
  // `currentIndex` walks the existing saved questions. A current question is consumed
  // at most once so two typed lines never inherit the same saved metadata.
  const consumedCurrent = new Set<number>();
  const matchByQuestion = new Map<number, number>();
  // Pass 1 — bind each typed line to an exact (text-equal) saved question.
  questions.forEach((question, questionIndex) => {
    const normalized = question.toLocaleLowerCase();
    const currentIndex = current.findIndex(
      (item, itemIndex) =>
        !consumedCurrent.has(itemIndex) && normalizedCurrent(item) === normalized,
    );
    if (currentIndex >= 0) {
      matchByQuestion.set(questionIndex, currentIndex);
      consumedCurrent.add(currentIndex);
    }
  });
  // Pass 2 — reuse the positionally-aligned saved question when it is still free.
  return questions.map((question, questionIndex) => {
    let currentIndex = matchByQuestion.get(questionIndex) ?? -1;
    if (currentIndex < 0 && current[questionIndex] && !consumedCurrent.has(questionIndex)) {
      currentIndex = questionIndex;
      consumedCurrent.add(questionIndex);
    }
    const existing = currentIndex >= 0 ? current[currentIndex] : undefined;
    return existing
      ? { ...existing, question, prompt: question }
      : {
          question,
          prompt: question,
          type: 'text',
          required: true,
          options: [],
        };
  });
}

export interface StoredEmployerJobDraft {
  editor: EmployerJobInput;
  editingId: string | null;
  editingVersion: number | null;
  skillsText: string;
  benefitsText: string;
  questionsText: string;
  revision: number;
  idempotencyKey: string;
}

export function readStoredEmployerJobDraft(organizationId: string): StoredEmployerJobDraft | null {
  return readSessionDraftParsed(
    STORAGE_KEYS.EMPLOYER_JOB_DRAFT(organizationId),
    (parsed): StoredEmployerJobDraft | null => {
      if (typeof parsed !== 'object' || parsed === null) return null;
      const draft = parsed as Partial<StoredEmployerJobDraft>;
      if (
        !draft.editor ||
        typeof draft.editor.title !== 'string' ||
        typeof draft.editor.description !== 'string' ||
        !Array.isArray(draft.editor.skills) ||
        !Array.isArray(draft.editor.benefits) ||
        !Array.isArray(draft.editor.screeningQuestions)
      ) {
        return null;
      }
      return {
        editor: draft.editor,
        editingId: typeof draft.editingId === 'string' ? draft.editingId : null,
        editingVersion:
          typeof draft.editingVersion === 'number' && draft.editingVersion > 0
            ? draft.editingVersion
            : null,
        skillsText: typeof draft.skillsText === 'string' ? draft.skillsText : '',
        benefitsText: typeof draft.benefitsText === 'string' ? draft.benefitsText : '',
        questionsText: typeof draft.questionsText === 'string' ? draft.questionsText : '',
        revision: typeof draft.revision === 'number' ? draft.revision : 1,
        idempotencyKey: typeof draft.idempotencyKey === 'string' ? draft.idempotencyKey : '',
      };
    },
  );
}
