import type { Application, ApplicationStatus } from '@jobs/shell/jobs/data/jobsApi';
import type { InterviewEvent } from '@jobs/shell/hub/auto-apply/autoApplyApi';

const DAY_MS = 24 * 60 * 60 * 1000;
const SUBMITTED: ReadonlySet<ApplicationStatus> = new Set([
  'applied',
  'interviewing',
  'offer',
  'accepted',
  'rejected',
  'no_response',
]);
const REPLIED: ReadonlySet<ApplicationStatus> = new Set([
  'interviewing',
  'offer',
  'accepted',
  'rejected',
]);
const INTERVIEWED: ReadonlySet<ApplicationStatus> = new Set(['interviewing', 'offer', 'accepted']);

export interface TrackerStats {
  /** Applications that went out: an apply date, or a stage only a sent application reaches. */
  submitted: number;
  /** Submitted applications with any employer reply: interview, offer, or rejection. */
  responded: number;
  interviewed: number;
  offers: number;
  responseRate: number | null;
  interviewRate: number | null;
  medianDaysToResponse: number | null;
  /** Replies with both an apply date and a reply time, the median's sample. */
  timedResponses: number;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Funnel numbers from the loaded applications and their interview events.
 * Stage history is not stored, so a reply is dated by the earliest interview
 * event for the role, else the last update of a role that has moved past Applied.
 */
export function trackerStats(
  applications: readonly Application[],
  interviews: readonly InterviewEvent[] = [],
): TrackerStats {
  const firstInterview = new Map<string, number>();
  for (const event of interviews) {
    if (!event.applicationId || event.status === 'dismissed') continue;
    const at = Date.parse(event.createdAt);
    const seen = firstInterview.get(event.applicationId);
    if (seen === undefined || (Number.isFinite(at) && (!Number.isFinite(seen) || at < seen))) {
      firstInterview.set(event.applicationId, at);
    }
  }

  let submitted = 0;
  let responded = 0;
  let interviewed = 0;
  let offers = 0;
  const responseDays: number[] = [];
  for (const app of applications) {
    if (app.status === 'tentative') continue;
    if (app.status === 'offer' || app.status === 'accepted') offers += 1;
    if (!app.appliedAt && !SUBMITTED.has(app.status)) continue;
    submitted += 1;
    const interviewAt = firstInterview.get(app.id);
    const hadInterview = interviewAt !== undefined;
    if (hadInterview || INTERVIEWED.has(app.status)) interviewed += 1;
    if (!hadInterview && !REPLIED.has(app.status)) continue;
    responded += 1;

    const applied = Date.parse(app.appliedAt ?? '');
    const candidates = [
      interviewAt ?? Number.NaN,
      REPLIED.has(app.status) ? Date.parse(app.updatedAt) : Number.NaN,
    ].filter((at) => Number.isFinite(at) && at >= applied);
    if (!Number.isFinite(applied) || candidates.length === 0) continue;
    responseDays.push((Math.min(...candidates) - applied) / DAY_MS);
  }

  return {
    submitted,
    responded,
    interviewed,
    offers,
    responseRate: submitted ? responded / submitted : null,
    interviewRate: submitted ? interviewed / submitted : null,
    medianDaysToResponse: median(responseDays),
    timedResponses: responseDays.length,
  };
}

export function formatRate(rate: number | null): string {
  return rate === null ? '—' : `${Math.round(rate * 100)}%`;
}

export function formatDays(days: number | null): string {
  if (days === null) return '—';
  if (days < 1) return '<1d';
  return `${Math.round(days)}d`;
}
