import { requestConfirm } from '@/lib/chrome/confirmDialogStore';
import type {
  ApplicantDetail,
  ApplicantStage,
  ApplicantSummary,
  EmployerInterview,
} from '@jobs/platform/api/employerApi';
import { formatEmployerDate } from './employerUi';

export const STAGE_LABELS: Record<ApplicantStage, string> = {
  new: 'New',
  screening: 'Screening',
  interview: 'Interview',
  offer: 'Offer',
  hired: 'Hired',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

export const CANDIDATE_PAGE_SIZE = 50;
export const CANDIDATE_BOARD_LIMIT = 500;
const TERMINAL_STAGES = new Set<ApplicantStage>(['hired', 'rejected', 'withdrawn']);

export function isTerminalStage(stage: ApplicantStage): boolean {
  return TERMINAL_STAGES.has(stage);
}

/** Asks before a move to a final stage; callers check {@link isTerminalStage} first. */
export function confirmFinalStage(stage: ApplicantStage, who: string): Promise<boolean> {
  return requestConfirm({
    title: `Move to ${STAGE_LABELS[stage]}?`,
    body: `Move ${who} to ${STAGE_LABELS[stage]}? This is a final stage and cannot be reopened.`,
    confirmLabel: `Move to ${STAGE_LABELS[stage]}`,
  });
}

export type TriageFilter = 'all' | 'unassigned' | 'stale';

export function applyTriageFilter(
  list: ApplicantSummary[],
  triage: TriageFilter,
  now = Date.now(),
): ApplicantSummary[] {
  if (triage === 'unassigned') {
    return list.filter((applicant) => !applicant.assigneeProfileId && !applicant.assigneeName);
  }
  if (triage === 'stale') {
    const cutoff = now - 7 * 86_400_000;
    return list.filter((applicant) => {
      if (isTerminalStage(applicant.stage)) return false;
      const ts = Date.parse(applicant.submittedAt || '');
      return Number.isFinite(ts) && ts < cutoff;
    });
  }
  return list;
}

// Scheduling an interview should advance an early-stage candidate into the
// 'interview' stage, but must never reopen a terminal stage (hired/rejected/
// withdrawn) or regress a candidate who is already at 'interview'/'offer'.
const PRE_INTERVIEW_STAGES = new Set<ApplicantStage>(['new', 'screening']);

export function shouldAdvanceToInterview(stage: ApplicantStage): boolean {
  return PRE_INTERVIEW_STAGES.has(stage);
}

/** A Date as a `datetime-local` input value, in local time. */
export function localDateTimeValue(value: Date): string {
  const local = new Date(value.getTime() - value.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function defaultInterviewTimes(): { start: string; end: string } {
  const start = new Date(Date.now() + 24 * 60 * 60_000);
  start.setMinutes(0, 0, 0);
  const end = new Date(start.getTime() + 60 * 60_000);
  return { start: localDateTimeValue(start), end: localDateTimeValue(end) };
}

export function formatInterviewTime(value: string, timezone: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Time unavailable';
  try {
    return date.toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: timezone,
    });
  } catch {
    return date.toLocaleString();
  }
}

export function applicantId(applicant: ApplicantSummary): string {
  return applicant.submissionId ?? applicant.id;
}

/**
 * A plain-text brief of one candidate for a hiring channel or an email to the
 * hiring manager: role, stage, owner, contact, next interview and answers.
 * Team notes stay out; they are internal to the workspace.
 */
export function candidateSummaryText(
  detail: ApplicantDetail,
  {
    ownerName,
    interviews = [],
    now = Date.now(),
  }: {
    ownerName?: string | null | undefined;
    interviews?: readonly EmployerInterview[];
    now?: number;
  } = {},
): string {
  const next = interviews
    .filter(
      (interview) => interview.status === 'scheduled' && Date.parse(interview.startsAt) >= now,
    )
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
  const lines = [
    `${detail.candidateName} · ${detail.jobTitle}`,
    `Stage: ${STAGE_LABELS[detail.stage] ?? detail.stage}`,
    `Applied: ${formatEmployerDate(detail.submittedAt)}`,
    `Owner: ${ownerName?.trim() || 'Unassigned'}`,
    detail.candidateEmail ? `Email: ${detail.candidateEmail}` : '',
    detail.candidatePhone ? `Phone: ${detail.candidatePhone}` : '',
    next ? `Next interview: ${formatInterviewTime(next.startsAt, next.timezone)}` : '',
    detail.submittedResume?.filename ? `Résumé: ${detail.submittedResume.filename}` : '',
  ].filter(Boolean);
  const answers = detail.answers.filter((item) => item.question.trim() && item.answer.trim());
  if (answers.length) {
    lines.push('', 'Screening answers:');
    for (const item of answers) lines.push(`- ${item.question.trim()}: ${item.answer.trim()}`);
  }
  return lines.join('\n');
}
