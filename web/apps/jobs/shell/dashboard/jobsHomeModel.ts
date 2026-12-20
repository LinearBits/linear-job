import type { Application, ApplicationStatus, InterviewEvent } from '@jobs/lib/types/jobTypes';
import type { ApplicationCounts, FollowUp, SavedSearch } from '@jobs/shell/jobs/data/jobsApi';
import type { ResumeSummary } from '@/platform/api/resumesApi';
import { inboxPath, inboxThreadPath, JOBS_PATHS, searchPath } from '@jobs/jobsPaths';
import { trackerCardPath } from '@jobs/shell/pipeline/applications/applicationText';

const DAY_MS = 86_400_000;

/** The pipeline stages the Home snapshot breaks applications into, in funnel order. */
export const PIPELINE_STAGES = [
  'tentative',
  'saved',
  'in_progress',
  'applied',
  'interviewing',
  'offer',
] as const satisfies readonly ApplicationStatus[];

type PipelineStage = (typeof PIPELINE_STAGES)[number];

const CLOSED_STATUSES: ReadonlySet<string> = new Set<ApplicationStatus>([
  'accepted',
  'rejected',
  'withdrawn',
  'no_response',
]);

export interface StageBreakdown {
  /** Every application still in play (not closed). */
  active: number;
  stages: Readonly<Record<PipelineStage, number>>;
  /** Finished either way: accepted, rejected, withdrawn or no response. */
  closed: number;
  /** Applications sent in the last 7 / 30 days; null when unknown (a guest's device list). */
  appliedLast7: number | null;
  appliedLast30: number | null;
}

function breakdown(
  stages: Record<PipelineStage, number>,
  rest: Omit<StageBreakdown, 'active' | 'stages'>,
): StageBreakdown {
  return {
    active:
      stages.tentative +
      stages.saved +
      stages.in_progress +
      stages.applied +
      stages.interviewing +
      stages.offer,
    stages,
    ...rest,
  };
}

/** Stage counts from the server's pipeline counts. */
export function stagesFromCounts(counts: ApplicationCounts): StageBreakdown {
  return breakdown(
    {
      tentative: counts.tentative ?? 0,
      saved: counts.saved ?? 0,
      in_progress: counts.in_progress ?? 0,
      applied: counts.applied ?? 0,
      interviewing: counts.interviewing ?? 0,
      offer: counts.offer ?? 0,
    },
    {
      closed:
        (counts.accepted ?? 0) +
        (counts.rejected ?? 0) +
        (counts.withdrawn ?? 0) +
        (counts.no_response ?? 0),
      appliedLast7: counts.appliedLast7 ?? null,
      appliedLast30: counts.appliedLast30 ?? null,
    },
  );
}

/** Stage counts tallied from a list (guest pipelines have no server counts). */
export function stagesFromApplications(
  applications: readonly Application[],
  now = Date.now(),
): StageBreakdown {
  const stages: Record<PipelineStage, number> = {
    tentative: 0,
    saved: 0,
    in_progress: 0,
    applied: 0,
    interviewing: 0,
    offer: 0,
  };
  let closed = 0;
  let last7 = 0;
  let last30 = 0;
  for (const { status, appliedAt } of applications) {
    if (status in stages) stages[status as PipelineStage] += 1;
    else if (CLOSED_STATUSES.has(status)) closed += 1;
    const sent = appliedAt ? Date.parse(appliedAt) : Number.NaN;
    if (Number.isFinite(sent) && sent <= now) {
      if (now - sent < 7 * DAY_MS) last7 += 1;
      if (now - sent < 30 * DAY_MS) last30 += 1;
    }
  }
  return breakdown(stages, { closed, appliedLast7: last7, appliedLast30: last30 });
}

/** How many weeks the Home activity chart covers. */
export const ACTIVITY_WEEKS = 12;

export interface ActivityWeek {
  /** Exclusive start and inclusive end of a rolling 7-day window, epoch ms. */
  start: number;
  end: number;
  applied: number;
}

/**
 * Applications sent per rolling 7-day window, oldest first, the last ending at
 * `now` — so the newest bar matches "applied this week" and the weekly goal.
 */
export function weeklyApplied(
  appliedAt: readonly (string | null | undefined)[],
  now = Date.now(),
  weeks = ACTIVITY_WEEKS,
): ActivityWeek[] {
  const buckets = Array.from({ length: weeks }, (_, index) => {
    const end = now - (weeks - 1 - index) * 7 * DAY_MS;
    return { start: end - 7 * DAY_MS, end, applied: 0 };
  });
  const first = buckets[0]?.start ?? now;
  for (const iso of appliedAt) {
    const sent = iso ? Date.parse(iso) : Number.NaN;
    if (!Number.isFinite(sent) || sent <= first || sent > now) continue;
    const bucket = buckets[weeks - 1 - Math.floor((now - sent) / (7 * DAY_MS))];
    if (bucket) bucket.applied += 1;
  }
  return buckets;
}

interface SavedSearchHit {
  id: string;
  name: string;
  /** Every role this search has alerted on so far (not just unseen ones). */
  hitCount: number;
  lastAlertAt?: string | undefined;
}

export interface SavedSearchSummary {
  /** Active saved searches. */
  total: number;
  /** Searches whose alerts have found roles, latest alert first, then most hits. */
  withHits: readonly SavedSearchHit[];
}

function timeOr(iso: string | undefined, fallback: number): number {
  const value = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(value) ? value : fallback;
}

export function summarizeSavedSearches(searches: readonly SavedSearch[]): SavedSearchSummary {
  const active = searches.filter((search) => search.active);
  const withHits = active
    .filter((search) => search.hitCount > 0)
    .sort((a, b) => timeOr(b.lastAlertAt, 0) - timeOr(a.lastAlertAt, 0) || b.hitCount - a.hitCount)
    .map(({ id, name, hitCount, lastAlertAt }) => ({ id, name, hitCount, lastAlertAt }));
  return { total: active.length, withHits };
}

/** The job search a saved search opens (its alert link does the same). */
export function savedSearchPath(id: string): string {
  return searchPath(`?savedSearch=${encodeURIComponent(id)}`);
}

/** Open interview events that still sit ahead of `now`, soonest first. */
export function upcomingInterviews(
  events: readonly InterviewEvent[],
  now: number,
): InterviewEvent[] {
  return events
    .filter((event) => {
      if (event.status === 'action_required') return true;
      if (event.status !== 'scheduled') return false;
      const starts = event.startsAt ? Date.parse(event.startsAt) : Number.NaN;
      return Number.isFinite(starts) && starts >= now;
    })
    .sort((a, b) => timeOrInfinity(a.startsAt) - timeOrInfinity(b.startsAt));
}

function timeOrInfinity(iso: string | undefined): number {
  return timeOr(iso, Number.POSITIVE_INFINITY);
}

/** How ready the active résumé is to drive matching. */
export type ResumeReadiness = 'missing' | 'processing' | 'needs_review' | 'failed' | 'ready';

export function resumeReadiness(resume: ResumeSummary | null): ResumeReadiness {
  if (!resume) return 'missing';
  switch (resume.parseStatus) {
    case 'processing':
      return 'processing';
    case 'needs_review':
      return 'needs_review';
    case 'failed':
      return 'failed';
    default:
      return 'ready';
  }
}

/** One suggested next step within Linear Jobs. */
export type HomeAction = {
  id: string;
  title: string;
  detail: string;
  cta: string;
  to: string;
};

export interface HomeActionInput {
  canPractice?: boolean;
  hasInbox?: boolean;
  stages: StageBreakdown | null;
  savedSearches: SavedSearchSummary | null;
  interviews: readonly InterviewEvent[] | null;
  /** Contact follow-ups that are due or overdue; null when unknown. */
  followUps?: readonly FollowUp[] | null;
  unread: number;
  /** Threads where the candidate wrote last and has had no reply (0 when unknown or private). */
  awaitingReplies?: number;
  now: number;
}

/** An alert counts as news on Home for this long after it fired. */
const FRESH_ALERT_MS = 7 * DAY_MS;

/**
 * The few things most worth doing next, most urgent first: an interview in
 * the next two days, a request waiting on a reply, follow-ups that are due,
 * unread replies, sent mail still waiting on an answer, a fresh saved-search
 * alert, and saved roles waiting to be applied to. Setup controls live in the
 * cards below this row.
 */
export function nextActions(
  input: HomeActionInput,
  limit = 3,
  dismissed: ReadonlySet<string> = new Set(),
): HomeAction[] {
  const actions: HomeAction[] = [];
  const soon = input.interviews?.find((event) => {
    const starts = event.startsAt ? Date.parse(event.startsAt) : Number.NaN;
    return (
      !dismissed.has(`interview-soon:${event.id}`) &&
      event.status === 'scheduled' &&
      starts >= input.now &&
      starts - input.now < 2 * DAY_MS
    );
  });
  if (soon) {
    actions.push({
      id: `interview-soon:${soon.id}`,
      title: `Get ready for ${soon.counterpart || soon.title}`,
      ...(input.canPractice === false
        ? {
            detail: 'Check the time and details before your interview.',
            cta: 'View interviews',
            to: JOBS_PATHS.interviews,
          }
        : {
            detail: 'Warm up in Mock Interviews before the conversation.',
            cta: 'Mock practice',
            to: JOBS_PATHS.mockInterviews,
          }),
    });
  }
  const needsReply = input.interviews?.find(
    (event) => event.status === 'action_required' && !dismissed.has(`interview-reply:${event.id}`),
  );
  if (needsReply) {
    actions.push({
      id: `interview-reply:${needsReply.id}`,
      title: `Reply to ${needsReply.counterpart || 'an interview request'}`,
      detail: 'An employer is waiting on a time from you.',
      cta: input.hasInbox === false ? 'View interviews' : 'Open request',
      to: input.hasInbox === false ? JOBS_PATHS.interviews : inboxThreadPath(needsReply.threadId),
    });
  }
  const due = (input.followUps ?? []).filter((item) => timeOr(item.followUpAt, 0) <= input.now);
  if (due.length > 0) {
    const first = due[0]!;
    actions.push({
      id: 'follow-up',
      title:
        due.length === 1
          ? `Follow up with ${first.contactName || first.companyName || 'your contact'}`
          : `${due.length} follow-ups due`,
      detail:
        due.length === 1
          ? first.summary ||
            (first.companyName
              ? `About your ${first.companyName} application.`
              : 'A reminder you set is due.')
          : 'Reminders you set on tracked applications are due.',
      cta: 'Open card',
      to:
        due.length === 1 && first.applicationId
          ? trackerCardPath(first.applicationId)
          : JOBS_PATHS.pipeline,
    });
  }
  if (input.hasInbox !== false && input.unread > 0) {
    actions.push({
      id: 'unread',
      title: `${input.unread} unread ${input.unread === 1 ? 'message' : 'messages'}`,
      detail: 'Recruiter replies and application updates in your inbox.',
      cta: 'Open inbox',
      to: JOBS_PATHS.inbox,
    });
  }
  const awaiting = input.awaitingReplies ?? 0;
  if (input.hasInbox !== false && awaiting > 0) {
    actions.push({
      id: 'awaiting-replies',
      title: `Waiting on ${awaiting} ${awaiting === 1 ? 'reply' : 'replies'}`,
      detail: 'You wrote last on these threads. A short, polite nudge often gets an answer.',
      cta: 'Review sent mail',
      to: inboxPath({ folder: 'awaiting' }),
    });
  }
  const topSearch = input.savedSearches?.withHits.find(
    (search) => input.now - timeOr(search.lastAlertAt, Number.NEGATIVE_INFINITY) < FRESH_ALERT_MS,
  );
  if (topSearch) {
    actions.push({
      id: 'alert-matches',
      title: `New alert for “${topSearch.name}”`,
      detail: `${topSearch.hitCount} ${topSearch.hitCount === 1 ? 'role' : 'roles'} matched this search so far.`,
      cta: 'Review roles',
      to: savedSearchPath(topSearch.id),
    });
  }
  if (input.stages && input.stages.stages.in_progress > 0) {
    const inProgress = input.stages.stages.in_progress;
    actions.push({
      id: 'finish-in-progress',
      title: `Finish ${inProgress} in-progress ${inProgress === 1 ? 'application' : 'applications'}`,
      detail: 'Applications you started haven’t been marked applied yet.',
      cta: 'Continue applying',
      to: `${JOBS_PATHS.pipeline}?status=in_progress`,
    });
  }
  if (input.stages && input.stages.stages.saved > 0) {
    const saved = input.stages.stages.saved;
    actions.push({
      id: 'apply-saved',
      title: `Apply to ${saved} saved ${saved === 1 ? 'role' : 'roles'}`,
      detail: 'Roles you saved are waiting for an application.',
      cta: 'Open pipeline',
      to: `${JOBS_PATHS.pipeline}?stage=saved`,
    });
  }
  return actions.filter((action) => !dismissed.has(action.id)).slice(0, limit);
}
